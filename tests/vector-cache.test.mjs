import assert from "node:assert/strict";
import { randomUUID, webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { buildSync } from "esbuild";
import { Miniflare, Response as WorkerResponse } from "miniflare";
import config from "../js/config.js";

const email = "owner@example.test";
const owner = randomUUID();
const other = randomUUID();
const token = "fake.owner.session";
const origin = "https://hexin-11.github.io";
const headers = { Authorization: "Bearer " + token, Origin: origin, "Content-Type": "application/json" };
const filename = relative => new URL(relative, import.meta.url);
const read = relative => readFileSync(filename(relative), "utf8");
const settings = JSON.parse(read("../worker/wrangler.jsonc"));
const binding = settings.durable_objects.bindings.find(item => item.name === "VECTOR_CACHE");
assert.ok(settings.migrations.some(v => v.new_sqlite_classes?.includes(binding.class_name)));
const script = buildSync({
  entryPoints: [fileURLToPath(filename("../worker/" + settings.main))], bundle: true, format: "esm", write: false
}).outputFiles[0].text;
const mf = new Miniflare({
  host: "127.0.0.1", script, modules: true, compatibilityDate: settings.compatibility_date,
  durableObjects: { VECTOR_CACHE: { className: binding.class_name, useSQLite: true } },
  bindings: { TUTOR_OWNER_EMAIL: email },
  outboundService: async request => {
    if (request.url !== config.supabaseUrl + "/auth/v1/user") return new WorkerResponse(null, { status: 403 });
    const auth = request.headers.get("Authorization");
    if (![headers.Authorization, "Bearer fake.other.session", "Bearer fake.foreign.session"].includes(auth)) {
      return new WorkerResponse(null, { status: 403 });
    }
    return WorkerResponse.json({ id: auth === headers.Authorization ? owner : other,
      email: auth === "Bearer fake.foreign.session" ? "foreign@example.test" : email, email_confirmed_at: "confirmed" });
  }
});
const url = config.agentApiBase + "/api/vectors";
const post = (body, overrides = {}) => mf.dispatchFetch(url, {
  method: "POST", headers: { ...headers, ...overrides }, body
});
const call = (action, args, overrides) => post(JSON.stringify({
  name: "xiaohe_vector_" + action, args: { p_owner: owner, ...args }
}), overrides);
const rpc = async (...params) => {
  const response = await call(...params);
  const result = await response.json();
  assert.equal(response.status, 200, JSON.stringify(result.error));
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.equal(result.error, null);
  return result.data;
};
const key = i => i.toString(16).padStart(64, "0");
const vec = (a, b = 0) => [a, b, ...Array(1022).fill(0)];
const item = (i, embedding = vec(1)) => ({ doc_hash: key(i), embedding });

async function testStore() {
  const known = { p_hashes: [key(1), key(2)] };
  assert.equal((await mf.dispatchFetch(url)).status, 405);
  for (const invalid of [{ Origin: "null" }, { Origin: "" }, { Origin: "https://external.test" },
    { Authorization: "" }, { Authorization: "Bearer fake.foreign.session" }]) {
    assert.equal((await call("known", known, invalid)).status, 403);
  }
  assert.equal((await call("known", { ...known, p_owner: other }, { "X-Verified-Owner": other })).status, 403);
  assert.equal((await post(" ".repeat(2 * 1024 * 1024 + 1))).status, 413);
  assert.equal((await post("{")).status, 400);
  assert.equal((await call("known", known, { "Content-Type": "text/plain" })).status, 415);
  assert.equal((await call("known", { ...known, text: "do not retain" })).status, 400);
  assert.equal((await call("known", { p_hashes: [key(1), "invalid"] })).status, 400);
  assert.equal((await call("known", { p_hashes: Array(4097).fill(key(1)) })).status, 400);
  assert.equal((await call("other", known)).status, 400);
  for (const invalid of [item(2, [1]), item(2, vec(0)), item(2, vec(2)), item(2, vec("1")),
    { ...item(2), text: "raw text" }, { ...item(2), doc_hash: "invalid" }]) {
    assert.equal((await call("upsert", { p_epoch: 0, p_items: [item(1), invalid] })).status, 400);
  }
  assert.deepEqual(await rpc("known", known), { epoch: 0, hashes: [] });
  const batch = { p_epoch: 0, p_items: [item(1), item(2, vec(0.8, 0.6)), item(3, vec(-1))] };
  assert.equal(await rpc("upsert", batch), 3);
  assert.equal(await rpc("upsert", batch), 0);
  assert.deepEqual((await rpc("known", known)).hashes.sort(), known.p_hashes);
  assert.deepEqual(await rpc("known", { ...known, p_owner: other }, { Authorization: "Bearer fake.other.session" }),
    { epoch: 0, hashes: [] });
  const query = { p_hashes: [key(2), key(3), key(2)], p_limit: 2, p_query: vec(1) };
  const hits = await rpc("match", query);
  assert.deepEqual(hits.map(row => row.doc_hash), [key(2), key(3)]);
  assert.ok(Math.abs(hits[0].score - 0.8) < 1e-6 && hits[1].score === -1);
  assert.deepEqual(await rpc("match", { ...query, p_limit: 1 }), hits.slice(0, 1));
  assert.equal((await call("match", { ...query, p_limit: 129 })).status, 400);
  assert.equal((await call("match", { ...query, p_query: vec(0) })).status, 400);
  assert.equal(await rpc("clear", {}), 1);
  assert.deepEqual(await rpc("known", known), { epoch: 1, hashes: [] });
  const stale = await call("upsert", batch);
  assert.deepEqual((await stale.json()).error, { message: "VECTOR_INDEX_CLEARED", code: "22023" });
}

async function testCapacity() {
  const all = Array.from({ length: 4096 }, (_, i) => key(i));
  for (let i = 0; i < all.length; i += 64) {
    const p_items = Array.from({ length: 64 }, (_, j) => item(i + j));
    assert.equal(await rpc("upsert", { p_epoch: 1, p_items }), 64);
  }
  const start = performance.now();
  const hits = await rpc("match", { p_hashes: all, p_limit: 128, p_query: vec(1) });
  assert.deepEqual(hits.map(row => row.doc_hash), all.slice(0, 128));
  console.log("Miniflare 4096 x 1024 cosine lookup (ms, includes local HTTP):", Math.round(performance.now() - start));
  assert.equal(await rpc("upsert", { p_epoch: 1, p_items: [item(4096)] }), 1);
  assert.deepEqual(await rpc("known", { p_hashes: [key(0), key(1), key(4096)] }),
    { epoch: 1, hashes: [key(1), key(4096)] });
  assert.equal(await rpc("clear", {}), 2);
}

function clientFixture() {
  const fixture = {
    current: owner, user: { id: owner, email }, error: { code: "PGRST202" }, calls: 0, sent: [],
    rpc() {
      fixture.calls++;
      return { data: fixture.error ? null : { epoch: 1, hashes: [] }, error: fixture.error };
    }
  };
  const window = {
    location: new URL(origin), setTimeout, clearTimeout, crypto: webcrypto,
    APP_CONFIG: { agentApiBase: "https://other.test" },
    AccountWorkspace: { currentOwner: () => fixture.current }, localStorage: { getItem: () => null }
  };
  const context = vm.createContext({
    window, fixture, TextEncoder, document: { readyState: "loading", addEventListener() {} },
    fetch: async (endpoint, opts) => {
      assert.equal(endpoint, url);
      assert.equal(opts.redirect, "error");
      assert.equal(opts.headers.Authorization, headers.Authorization);
      fixture.sent.push(opts.body);
      const result = await post(opts.body);
      if (fixture.switchAccount) fixture.current = other;
      return result;
    }
  });
  vm.runInContext(read("../js/cloud-sync.js").replace(/\}\)\(\);\s*$/, `
    activeOwnsPrivateLessons = true; roleStatus = "ready"; activeUser = fixture.user;
    client = { rpc: fixture.rpc, auth: { getSession: async () => ({
      data: { session: { user: fixture.user, access_token: "${token}" } }
    }) } };
  })();`), context);
  vm.runInContext(read("../js/agent-vector-store.js"), context);
  return { fixture, auth: window.CloudAuth, store: window.XiaoHeVectorStore.open() };
}

async function testClient() {
  const args = { p_owner: owner, p_hashes: [] };
  const known = "xiaohe_vector_known";
  const pg = clientFixture();
  for (const code of ["42501", "403", "PGRST000", "network"]) {
    pg.fixture.error = { code };
    assert.equal((await pg.auth.vectorRpc(known, args)).error.code, code);
    assert.equal(pg.auth.vectorBackend(), "");
  }
  pg.fixture.error = null;
  await pg.auth.vectorRpc(known, args);
  assert.equal(pg.auth.vectorBackend(), "pgvector");
  pg.fixture.error = { code: "PGRST202" };
  assert.equal((await pg.auth.vectorRpc(known, args)).error.code, "PGRST202");
  assert.equal(pg.fixture.sent.length, 0);
  const { store, auth, fixture } = clientFixture();
  const text = "a private lesson";
  assert.equal(await store.upsert([{ text, vector: vec(1) }]), 1);
  assert.equal(auth.vectorBackend(), "cloudflare");
  assert.equal((await store.match(vec(1), [text])).get(text), 1);
  assert.ok(fixture.sent.every(body => !body.includes(text)));
  assert.equal(fixture.calls, 1);
  const another = clientFixture().store;
  assert.ok((await another.known([text])).has(text));
  await store.clear();
  await assert.rejects(another.upsert([{ text, vector: vec(1) }]), /VECTOR_INDEX_CLEARED/);
  await assert.rejects(auth.vectorRpc(known, { ...args, p_owner: other }), /VECTOR_ACCESS_DENIED/);
  fixture.switchAccount = true;
  await assert.rejects(auth.vectorRpc(known, args), /VECTOR_ACCESS_DENIED/);
  assert.equal(auth.vectorBackend(), "");
}

try {
  await testStore();
  await testCapacity();
  await testClient();
} finally { await mf.dispose(); }
console.log("SQLite vector cache isolation, epochs, ranking, capacity and pgvector fallback passed.");
