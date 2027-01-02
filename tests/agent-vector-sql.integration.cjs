// Optional, in-memory integration test. Requires @electric-sql/pglite 0.6.4
// and @electric-sql/pglite-pgvector 0.2.0. No live database or keys needed.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { PGlite } = require("@electric-sql/pglite");
const { vector } = require("@electric-sql/pglite-pgvector");
const sql = fs.readFileSync(path.resolve(__dirname, "../supabase/agent-vectors.sql"), "utf8");
const a = "00000000-0000-4000-8000-000000000001";
const b = "00000000-0000-4000-8000-000000000002";
const h1 = "a".repeat(64), h2 = "b".repeat(64), h3 = "c".repeat(64);
const vec = Array.from({ length: 1024 }, (_, i) => Number(i === 0));
const other = [...vec].reverse();
const item = (doc_hash, embedding = vec) => ({ doc_hash, embedding });

async function run(schema) {
  const db = new PGlite({ extensions: { vector } });
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      create table auth.users(id uuid primary key);
      insert into auth.users values ('${a}'), ('${b}');
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub',true), '')::uuid
      $$;
      create function auth.jwt() returns jsonb language sql stable as $$
        select nullif(current_setting('request.jwt.claims',true), '')::jsonb
      $$;
      grant usage on schema auth to authenticated, anon;
    `);
    if (schema === "public") await db.exec("create extension vector with schema public;");
    await db.exec(sql);
    await db.exec(sql);
    const rows = async (query, params = []) => (await db.query(query, params)).rows;
    const call = async (query, params) => (await rows("select public.xiaohe_vector_" + query + " as result", params))[0].result;
    const signIn = async user => db.exec(`set role authenticated; set request.jwt.claim.sub = '${user}';`);
    const known = (user, hashes) => call("known($1,$2)", [user, hashes]);
    const write = (user, items, epoch = 0) => call("upsert($1,$2,$3)", [user, epoch, JSON.stringify(items)]);
    const search = (user, hashes, limit = 128, q = vec) =>
      rows("select * from public.xiaohe_vector_match($1,$2,$3,$4)", [user, q, hashes, limit]);
    const clear = user => call("clear($1)", [user]);
    const auto = (user, enabled) => call("auto($1,$2)", [user, enabled]);
    await db.exec("set role anon;");
    await assert.rejects(known(a, [h1]), /permission denied/);
    await assert.rejects(auto(a, true), /permission denied/);
    await db.exec("set role authenticated;");
    await assert.rejects(write(a, [item(h1)]), /OWNER_CHANGED/);
    await signIn(a);
    assert.deepEqual(await known(a, [h1]), { hashes: [], epoch: 0, automatic: null });
    assert.equal(await auto(a, true), true);
    assert.equal((await known(a, [])).automatic, true);
    assert.equal(await write(a, [item(h1), item(h2, other)]), 2);
    await db.exec(`set request.jwt.claims = '{"is_anonymous":true}'`);
    assert.deepEqual(await rows("select owner_id from xiaohe_private.bge_m3_v1"), []);
    await assert.rejects(known(a, [h1]), /OWNER_CHANGED/);
    await assert.rejects(write(a, [item(h3)]), /OWNER_CHANGED/);
    await assert.rejects(clear(a), /OWNER_CHANGED/);
    await assert.rejects(auto(a, false), /OWNER_CHANGED/);
    await db.exec(`set request.jwt.claims = '{"is_anonymous":false}'`);
    assert.equal(await write(a, [item(h1)]), 0);
    assert.deepEqual(await search(a, [h1, h2]), [{ doc_hash: h1, score: 1 }, { doc_hash: h2, score: 0 }]);
    assert.deepEqual(await search(a, [h2]), [{ doc_hash: h2, score: 0 }]);
    assert.equal((await search(a, [h1, h2], 1)).length, 1);
    await assert.rejects(write(a, [item(h3), item("not-a-hash")]), /check constraint/);
    assert.deepEqual((await known(a, [h3])).hashes, []);
    await assert.rejects(write(a, [item(h3, [1])]), /dimensions/);
    await assert.rejects(write(a, [item(h3, vec.map(() => 0))]), /check constraint/);
    await assert.rejects(write(a, new Array(65).fill(item(h3))), /INVALID_VECTOR_BATCH/);
    await assert.rejects(known(a, Array(4097).fill(h1)), /INVALID_VECTOR_HASHES/);
    await assert.rejects(search(a, [h1], 129), /INVALID_VECTOR_QUERY/);
    await assert.rejects(search(a, [h1], 1, [1]), /INVALID_VECTOR_QUERY/);
    await signIn(b);
    await assert.rejects(auto(a, false), /OWNER_CHANGED/);
    await assert.rejects(write(a, [item(h3)]), /OWNER_CHANGED/);
    await assert.rejects(known(a, [h1]), /OWNER_CHANGED/);
    await assert.rejects(search(a, [h1]), /OWNER_CHANGED/);
    await assert.rejects(clear(a), /OWNER_CHANGED/);
    assert.deepEqual(await rows("select owner_id from xiaohe_private.bge_m3_v1"), []);
    assert.deepEqual(await rows("delete from xiaohe_private.bge_m3_v1 returning owner_id"), []);
    await assert.rejects(db.query("insert into xiaohe_private.vector_epochs(owner_id) values($1)", [a]), /row-level security/);
    assert.deepEqual(await search(b, [h1, h2]), []);
    assert.equal(await write(b, [item(h1, other)]), 1);
    assert.deepEqual(await search(b, [h1]), [{ doc_hash: h1, score: 0 }]);
    await signIn(a);
    assert.equal(await clear(a), 1);
    await assert.rejects(write(a, [item(h1)]), /INDEX_CLEARED/);
    assert.deepEqual(await known(a, [h1, h2]), { hashes: [], epoch: 1, automatic: false });
    await assert.rejects(write(a, [item(h1)], 1), /INDEX_CLEARED/);
    await auto(a, true);
    if (schema === "extensions") {
      await db.exec(`
        insert into xiaohe_private.bge_m3_v1(owner_id, doc_hash, embedding)
          select auth.uid(), lpad(i::text,64,'0'),
            (array[1] || array_fill(0, array[1023]))::extensions.vector
          from generate_series(1,4096) i;
      `);
      assert.equal(await write(a, [item(h3)], 1), 1);
      assert.deepEqual((await known(a, [h3])).hashes, [h3]);
      assert.equal((await rows("select count(*) as n from xiaohe_private.bge_m3_v1"))[0].n, 4096);
    }
    await signIn(b);
    assert.deepEqual(await known(b, [h1, h2]), { hashes: [h1], epoch: 0, automatic: null });
    await auto(b, false);
    await auto(b, false);
    assert.deepEqual(await known(b, [h1]), { hashes: [h1], epoch: 1, automatic: false });
    await auto(b, true);
    await assert.rejects(write(b, [item(h2)]), /INDEX_CLEARED/);
    await db.exec(`reset role; delete from auth.users where id = '${b}';`);
    await signIn(b);
    assert.deepEqual(await known(b, [h1]), { hashes: [], epoch: 0, automatic: null });
    console.log("pgvector migration, cosine search, RPC grants, RLS and stale writes passed in", schema);
  } finally { await db.close(); }
}
run("extensions").then(() => run("public")).catch(e => {
  console.error(e.message, e.where || e.stack?.split("\n").slice(0, 4));
  process.exitCode = 1;
});
