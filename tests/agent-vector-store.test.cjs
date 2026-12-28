const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { webcrypto } = require("node:crypto");

const source = fs.readFileSync(path.resolve(__dirname, "../js/agent-vector-store.js"), "utf8");
const unit = (i = 0, n = 1) => { const row = new Float32Array(1024); row[i] = n; return row; };

function page(user, vectorRpc) {
  let workspace = user;
  const window = {
    crypto: webcrypto,
    AccountWorkspace: { currentOwner: () => workspace },
    CloudAuth: { getState: () => ({ signedIn: !!user, userId: user }), vectorRpc }
  };
  vm.runInNewContext(source, { window, TextEncoder }, { filename: "agent-vector-store.js" });
  return { open: window.XiaoHeVectorStore.open, switchAccount: id => { workspace = id; } };
}

async function test() {
  const calls = [];
  const docs = new Map();
  let epoch = 0;
  async function rpc(name, params, signal) {
    assert.ok(!signal?.aborted);
    const { p_owner, p_items, p_hashes, p_epoch, p_limit, p_query } = params;
    assert.equal(p_owner, "learner");
    assert.doesNotMatch(JSON.stringify(params), /私人课程|unrelated recording/);
    assert.ok(!p_hashes || p_hashes.length <= 4096);
    calls.push(name);
    if (name === "xiaohe_vector_known") return { data: { epoch, hashes: p_hashes.filter(key => docs.has(key)) } };
    if (name === "xiaohe_vector_upsert") {
      assert.ok(p_items.length <= 64);
      if (p_epoch !== epoch) return { error: { message: "VECTOR_INDEX_CLEARED", code: "22023" } };
      const count = docs.size;
      for (const item of p_items) {
        assert.match(item.doc_hash, /^[0-9a-f]{64}$/);
        assert.equal(item.embedding.length, 1024);
        assert.equal(item.embedding[0], 1);
        docs.set(item.doc_hash, item.embedding);
      }
      return { data: docs.size - count };
    }
    if (name === "xiaohe_vector_match") {
      assert.ok(p_limit <= 128);
      assert.equal(p_query[1], 1);
      return { data: [...p_hashes.filter(key => docs.has(key)).slice(0, p_limit - 1)
        .map(doc_hash => ({ doc_hash, score: 0.75 })), { doc_hash: "not_requested", score: 0.99 }] };
    }
    assert.equal(name, "xiaohe_vector_clear");
    docs.clear();
    return { data: ++epoch };
  }
  assert.equal(page(null, rpc).open(), null);
  assert.equal(page("learner", undefined).open(), null);
  const browser = page("learner", rpc);
  const db = browser.open();
  const privateDocs = Array.from({ length: 66 }, (_, i) => "私人课程 " + i);
  assert.equal((await db.known(privateDocs)).size, 0);
  assert.equal(await db.upsert(privateDocs.map(text => ({ text, vector: unit(0, 4) }))), 66);
  assert.equal(calls.filter(name => name === "xiaohe_vector_upsert").length, 2);
  const first = [...docs.keys()][0];
  const remote = page("learner", rpc).open();
  const known = await remote.known([...privateDocs, "unrelated recording"]);
  assert.deepEqual(Array.from(known), privateDocs);
  assert.equal(await remote.upsert([{ text: privateDocs[0], vector: unit() }]), 0);
  const hits = await remote.match(unit(1, 4), [privateDocs[9], "unrelated recording"], { limit: 999 });
  assert.equal(hits.size, 1);
  assert.equal(hits.get(privateDocs[9]), 0.75);
  const foreign = page("someoneElse", async (_name, body) => {
    assert.notEqual(body.p_hashes[0], first);
    return { data: { epoch: 0, hashes: [first] } };
  }).open();
  assert.equal((await foreign.known([privateDocs[0]])).size, 0);
  const abort = new AbortController();
  abort.abort();
  await assert.rejects(db.known(privateDocs, { signal: abort.signal }), { name: "AbortError" });
  await assert.rejects(db.match([1], privateDocs), /DIMENSION_MISMATCH/);
  await assert.rejects(db.match(unit(0, NaN), privateDocs), /INVALID_VECTOR/);
  await assert.rejects(db.upsert([{ text: "hello", vector: unit(0, 0) }]), /INVALID_VECTOR/);
  await assert.rejects(db.known(["x".repeat(601)]), /INVALID_VECTOR_TEXT/);
  const large = Array.from({ length: 4097 }, (_, i) => "doc " + i);
  const count = calls.length;
  assert.equal((await db.known(large)).size, 0);
  assert.equal(calls.length, count + 2);
  await db.clear();
  assert.equal(docs.size, 0);
  await assert.rejects(db.known(privateDocs), /INDEX_CLEARED/);
  await assert.rejects(remote.upsert([{ text: "stale", vector: unit() }]), /INDEX_CLEARED/);
  assert.equal((await browser.open().known(privateDocs)).size, 0);
  const tab = page("learner", async () => {
    tab.switchAccount("different");
    return { data: { epoch: 0, hashes: [] } };
  });
  await assert.rejects(tab.open().known(["changing"]), /OWNER_CHANGED/);
  assert.equal(tab.open(), null);
  await assert.rejects(page("learner", async () => ({ error: { message: "private provider detail" } }))
    .open().known(["text"]), /STORE_UNAVAILABLE/);
  console.log("Verified vector RPC batching, scoped hashes, owner isolation, clear fencing and restricted matches.");
}
test().catch(error => { console.error(error); process.exitCode = 1; });
