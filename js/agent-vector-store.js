(function () {
  "use strict";

  const model = "@cf/baai/bge-m3";
  const capacity = 4096;
  const dimensions = 1024;
  const maxResults = 128;
  const batchSize = 64;
  let revision = 0;

  function currentOwner() {
    const auth = window.CloudAuth?.getState?.();
    return auth?.signedIn && auth.userId && auth.userId !== "guest" &&
      auth.userId === window.AccountWorkspace?.currentOwner?.() ? auth.userId : null;
  }

  function normalize(input) {
    if (!(Array.isArray(input) || ArrayBuffer.isView(input)) || input.length !== dimensions) {
      throw new Error("VECTOR_DIMENSION_MISMATCH");
    }
    const values = Array.from(input);
    const size = Math.sqrt(values.reduce((sum, n) => sum + n * n, 0));
    if (!values.every(Number.isFinite) || !Number.isFinite(size) || !size) throw new Error("INVALID_VECTOR");
    return values.map(n => n / size);
  }

  // A session is bound to one account and one index version. The caller
  // decides which visible, consented documents to index; never pass a chat
  // query to upsert. The database receives vectors and opaque hashes only.
  function open() {
    const owner = currentOwner();
    if (!owner || !window.CloudAuth?.vectorRpc || !window.crypto?.subtle) return null;
    const version = revision;
    const hashes = new Map();
    const encoder = new TextEncoder();
    const prefix = "xiaohe:v1\0" + owner + "\0" + model + "\0";
    let epoch;
    let automatic;

    function check(signal) {
      if (signal?.aborted) {
        const error = new Error("VECTOR_CANCELLED");
        error.name = "AbortError";
        throw error;
      }
      if (owner !== currentOwner()) throw new Error("VECTOR_OWNER_CHANGED");
      if (version !== revision) throw new Error("VECTOR_INDEX_CLEARED");
    }

    async function rpc(method, params, signal) {
      check(signal);
      const { data, error } = await window.CloudAuth.vectorRpc("xiaohe_vector_" + method,
        { p_owner: owner, ...params }, signal);
      check(signal);
      if (error) {
        const failure = new Error(error.message === "VECTOR_INDEX_CLEARED" ? error.message : "VECTOR_STORE_UNAVAILABLE");
        failure.code = error.code;
        throw failure;
      }
      return data;
    }

    async function hash(text) {
      if (typeof text !== "string" || !text.trim() || text.length > 600) throw new Error("INVALID_VECTOR_TEXT");
      if (hashes.has(text)) return hashes.get(text);
      const digest = await window.crypto.subtle.digest("SHA-256", encoder.encode(prefix + text));
      const hex = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
      hashes.set(text, hex);
      if (hashes.size > capacity) hashes.delete(hashes.keys().next().value);
      return hex;
    }

    async function* pages(texts, signal) {
      const unique = Array.from(new Set(texts));
      for (let start = 0; start < unique.length || start === 0; start += capacity) {
        const page = unique.slice(start, start + capacity);
        const byHash = new Map();
        for (let offset = 0; offset < page.length; offset += 128) {
          check(signal);
          const part = page.slice(offset, offset + 128);
          const keys = await Promise.all(part.map(hash));
          keys.forEach((key, i) => byHash.set(key, part[i]));
        }
        yield byHash;
      }
    }

    async function known(texts, { signal } = {}) {
      const result = new Set();
      for await (const page of pages(texts, signal)) {
        const data = await rpc("known", { p_hashes: [...page.keys()] }, signal);
        if (!Array.isArray(data?.hashes) || !Number.isSafeInteger(data.epoch) || data.epoch < 0) {
          throw new Error("INVALID_VECTOR_RESPONSE");
        }
        if (epoch !== undefined && epoch !== data.epoch) throw new Error("VECTOR_INDEX_CLEARED");
        epoch = data.epoch;
        automatic = data.automatic;
        if (automatic != null && typeof automatic !== "boolean") throw new Error("INVALID_VECTOR_RESPONSE");
        for (const key of data.hashes) if (page.has(key)) result.add(page.get(key));
      }
      check(signal);
      return result;
    }

    async function upsert(entries, { signal } = {}) {
      check(signal);
      if (!entries.length) return 0;
      if (epoch === undefined) await known([], { signal });
      let count = 0;
      for (let offset = 0; offset < entries.length; offset += batchSize) {
        check(signal);
        const items = await Promise.all(entries.slice(offset, offset + batchSize).map(async ({ text, vector }) =>
          ({ doc_hash: await hash(text), embedding: normalize(vector) })));
        const saved = await rpc("upsert", { p_epoch: epoch, p_items: items }, signal);
        if (!Number.isSafeInteger(saved) || saved < 0 || saved > items.length) throw new Error("INVALID_VECTOR_RESPONSE");
        count += saved;
      }
      return count;
    }

    async function match(queryVector, texts, { signal, limit = 64 } = {}) {
      check(signal);
      const query = normalize(queryVector);
      const top = Number.isSafeInteger(limit) ? Math.max(1, Math.min(limit, maxResults)) : 64;
      const hits = [];
      for await (const page of pages(texts, signal)) {
        if (!page.size) break;
        const data = await rpc("match", { p_hashes: [...page.keys()], p_query: query, p_limit: top }, signal);
        if (!Array.isArray(data) || data.length > top) throw new Error("INVALID_VECTOR_RESPONSE");
        // Join only to fresh, authorized text. Deleted or edited records
        // cannot be reconstructed from the stored embeddings.
        for (const hit of data) {
          if (page.has(hit?.doc_hash) && Number.isFinite(hit.score)) {
            hits.push([page.get(hit.doc_hash), Math.min(1, Math.max(-1, hit.score))]);
          }
        }
      }
      check(signal);
      return new Map(hits.sort((a, b) => b[1] - a[1]).slice(0, top));
    }

    async function clear({ signal } = {}) {
      const next = await rpc("clear", {}, signal);
      if (!Number.isSafeInteger(next) || next < 1) throw new Error("INVALID_VECTOR_RESPONSE");
      revision++;
      hashes.clear();
    }

    async function setAutomatic(enabled, { signal } = {}) {
      if (epoch === undefined) await known([], { signal });
      // Legacy stores support manual indexing only.
      if (automatic === undefined) return false;
      if (automatic !== enabled) {
        const result = await rpc("auto", { p_enabled: enabled }, signal);
        if (result !== enabled) throw new Error("INVALID_VECTOR_RESPONSE");
        automatic = enabled;
        epoch = undefined;
      }
      return true;
    }

    return Object.freeze({ known, upsert, match, clear, setAutomatic, get automatic() { return automatic; } });
  }

  window.XiaoHeVectorStore = Object.freeze({ open, model, capacity, dimensions });
})();
