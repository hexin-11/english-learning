import { verifiedOwnerId, readPrivateBody } from "./tutor-relay.mjs";

// A new embedding model or dimension must use a new namespace.
const namespace = "xiaohe:v1:@cf/baai/bge-m3:";
const maxBody = 2 * 1024 * 1024;
const capacity = 4096;
const dimensions = 1024;
const ownerId = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const hash = key => typeof key === "string" && /^[0-9a-f]{64}$/.test(key);
const validHashes = keys => Array.isArray(keys) && keys.length <= capacity && keys.every(hash);
const exact = (item, keys) => item && typeof item === "object" && !Array.isArray(item)
  && Object.keys(item).length === keys.length && keys.every(key => Object.hasOwn(item, key));
const fail = (message, code = "22023", status = 400) => Response.json({ data: null, error: { message, code } }, { status });
const ok = data => Response.json({ data, error: null });

function unit(row) {
  if (!Array.isArray(row) || row.length !== dimensions) return null;
  let sum = 0;
  for (const value of row) {
    if (!Number.isFinite(value)) return null;
    sum += value * value;
  }
  const norm = Math.sqrt(sum);
  if (norm < 0.999 || norm > 1.001) return null;
  const vector = new Float32Array(dimensions);
  for (let i = 0; i < dimensions; i++) vector[i] = row[i] / norm;
  return vector;
}

export async function vectorCacheRequest(request, env, cors) {
  const headers = { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
  const reject = (status, error) => Response.json({ error }, { status, headers });
  if (request.method !== "POST") return reject(405, "METHOD_NOT_ALLOWED");
  if (!env.VECTOR_CACHE) return reject(503, "VECTOR_STORE_UNAVAILABLE");
  const origin = request.headers.get("Origin");
  if (!origin || origin === "null") return reject(403, "FORBIDDEN");
  const owner = await verifiedOwnerId(request, env);
  if (!owner || !ownerId.test(owner)) return reject(403, "FORBIDDEN");
  if (Number(request.headers.get("Content-Length")) > maxBody) return reject(413, "BODY_TOO_LARGE");
  try {
    const id = env.VECTOR_CACHE.idFromName(namespace + owner);
    // Parse the large payload once, inside the selected object's byte limit.
    // Never forward the caller's credentials or a caller-selected owner header.
    const result = await env.VECTOR_CACHE.get(id).fetch("https://vectors.internal/rpc", {
      method: "POST", headers: {
        "Content-Type": request.headers.get("Content-Type") || "",
        "X-Verified-Owner": owner
      }, body: request.body, duplex: "half"
    });
    return new Response(result.body, { status: result.status, headers });
  } catch { return reject(503, "VECTOR_STORE_UNAVAILABLE"); }
}

// One SQLite object per verified owner. No source text, chat, raw query or
// credentials are stored. Only document hashes and normalized BGE-M3 vectors.
export class VectorCache {
  constructor(ctx) {
    this.storage = ctx.storage;
    this.sql = ctx.storage.sql;
    this.sql.exec("CREATE TABLE IF NOT EXISTS epochs (id INTEGER PRIMARY KEY, epoch INTEGER NOT NULL)");
    this.sql.exec("INSERT OR IGNORE INTO epochs VALUES(1,0)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS vectors (doc_hash TEXT UNIQUE NOT NULL, embedding BLOB NOT NULL)");
  }

  epoch() {
    return this.sql.exec("SELECT epoch FROM epochs WHERE id=1").one().epoch;
  }

  async fetch(request) {
    const { body, response } = await readPrivateBody(request, maxBody, {});
    if (response) return response;
    if (!exact(body, ["name", "args"])) return fail("INVALID_VECTOR_REQUEST");
    const { name, args } = body;
    const owner = request.headers.get("X-Verified-Owner");
    if (!owner || args?.p_owner !== owner) return fail("VECTOR_OWNER_CHANGED", "42501", 403);
    try {
      if (name === "xiaohe_vector_known" && exact(args, ["p_owner", "p_hashes"]) && validHashes(args.p_hashes)) {
        const rows = this.sql.exec("SELECT doc_hash FROM vectors WHERE doc_hash IN (SELECT value FROM json_each(?))",
          JSON.stringify(args.p_hashes));
        return ok({ epoch: this.epoch(), hashes: rows.toArray().map(row => row.doc_hash) });
      }
      if (name === "xiaohe_vector_upsert" && exact(args, ["p_owner", "p_epoch", "p_items"])) {
        return this.upsert(args);
      }
      if (name === "xiaohe_vector_match" && exact(args, ["p_owner", "p_query", "p_hashes", "p_limit"])) {
        return this.match(args);
      }
      if (name === "xiaohe_vector_clear" && exact(args, ["p_owner"])) {
        return ok(this.storage.transactionSync(() => {
          this.sql.exec("UPDATE epochs SET epoch=epoch+1 WHERE id=1");
          this.sql.exec("DELETE FROM vectors");
          return this.epoch();
        }));
      }
      return fail("INVALID_VECTOR_REQUEST");
    } catch { return fail("VECTOR_STORE_UNAVAILABLE", "UNAVAILABLE", 503); }
  }

  upsert({ p_epoch, p_items }) {
    if (!Array.isArray(p_items) || !p_items.length || p_items.length > 64) return fail("INVALID_VECTOR_BATCH");
    if (p_epoch !== this.epoch()) return fail("VECTOR_INDEX_CLEARED");
    const batch = [];
    for (const item of p_items) {
      if (!exact(item, ["doc_hash", "embedding"]) || !hash(item.doc_hash)) return fail("INVALID_VECTOR_BATCH");
      const vector = unit(item.embedding);
      if (!vector) return fail("INVALID_VECTOR_BATCH");
      batch.push([item.doc_hash, vector.buffer]);
    }
    // No await between checking the epoch and committing the whole batch.
    return ok(this.storage.transactionSync(() => {
      let count = 0;
      for (const [key, bytes] of batch) {
        const rows = this.sql.exec("INSERT OR IGNORE INTO vectors VALUES (?,?) RETURNING 1", key, bytes);
        count += rows.toArray().length;
      }
      if (count) {
        const excess = this.sql.exec("SELECT COUNT(*) AS n FROM vectors").one().n - capacity;
        if (excess > 0) this.sql.exec("DELETE FROM vectors WHERE rowid IN (SELECT rowid FROM vectors ORDER BY rowid LIMIT ?)", excess);
      }
      return count;
    }));
  }

  match({ p_hashes, p_query, p_limit }) {
    if (!Number.isInteger(p_limit) || p_limit < 1 || p_limit > 128 || !validHashes(p_hashes)) return fail("INVALID_VECTOR_QUERY");
    const query = unit(p_query);
    if (!query) return fail("INVALID_VECTOR_QUERY");
    const rows = this.sql.exec("SELECT doc_hash,embedding FROM vectors WHERE doc_hash IN (SELECT value FROM json_each(?))",
      JSON.stringify(p_hashes));
    const hits = [];
    // Stream only the caller's current, permitted candidates. Both vectors
    // are normalized, so cosine similarity reduces to a dot product.
    for (const { doc_hash, embedding } of rows) {
      const vector = new Float32Array(embedding);
      let score = 0;
      for (let i = 0; i < dimensions; i++) score += query[i] * vector[i];
      hits.push({ doc_hash, score: Math.min(1, Math.max(-1, score)) });
    }
    hits.sort((a, b) => b.score - a.score || (a.doc_hash < b.doc_hash ? -1 : 1));
    return ok(hits.slice(0, p_limit));
  }
}
