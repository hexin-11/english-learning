// Exercise the actual worker message path with tiny fixtures, no model downloads.
import assert from "node:assert/strict";
import { test } from "node:test";

function prefix(values, shape = "1, 1, 2") {
  const header = Buffer.alloc(128, 32);
  header.write("\x93NUMPY\x01\x00", "latin1");
  header.writeUInt16LE(118, 8);
  header.write(`{'descr': '<f4', 'fortran_order': False, 'shape': (${shape}), }`, 10);
  header[127] = 10;
  return Buffer.concat([header, Buffer.from(Float32Array.from(values).buffer)]);
}

test("required voice BOS is lazy, validated, retried and prepended only for clones", async t => {
  const bundle = {
    tokenizer_file: "tokenizer.model", sample_rate: 24000, samples_per_frame: 1920,
    flow_lm_state_manifest: [], mimi_state_manifest: [], latent_dim: 1, conditioning_dim: 2,
    insert_bos_before_voice: true, bos_before_voice_file: "bos.npy"
  };
  const assets = new Map([
    ["tokenizer.model", Uint8Array.of(10, 3, 10, 1, 65)],
    ["voices.bin", Buffer.from("PTVB1\x01\0\0\0\x04\0alba\0\0")]
  ]);
  const cache = new Map();
  let downloads = 0;
  let response;
  const conditioned = [];
  globalThis.self = { postMessage(msg) { if (msg.id) response = msg; } };
  globalThis.caches = { open: async () => ({
    match: url => cache.get(url)?.clone(),
    put: (url, value) => cache.set(url, value),
    delete: url => cache.delete(url)
  }) };
  globalThis.fakeOrt = {
    env: { wasm: {} },
    Tensor: class { constructor(type, data, dims) { Object.assign(this, { type, data, dims }); } },
    InferenceSession: { create: () => ({
      outputNames: ["embedding"],
      run({ audio, text_embeddings }) {
        if (audio) return { embedding: { dims: [1, 1, 2], data: [3, 4] } };
        conditioned.push({ dims: text_embeddings.dims, data: [...text_embeddings.data] });
        return {};
      }
    }) }
  };
  t.after(() => {
    delete globalThis.self;
    delete globalThis.caches;
    delete globalThis.fakeOrt;
  });
  t.mock.method(globalThis, "fetch", async url => {
    const name = url.split("/").pop();
    if (name === "bundle.json") return Response.json(bundle);
    if (name === "bos.npy") {
      downloads++;
      if (!assets.has(name)) return new Response(null, { status: 404 });
    }
    return new Response(assets.get(name) ?? Uint8Array.of(1));
  });
  await import("../vendor/pocket-tts-js/src/worker.js");
  async function send(type, payload) {
    response = null;
    await self.onmessage({ data: { id: 1, type, payload } });
    return response;
  }
  const config = {
    language: "english_2026-04", voiceCloning: true, cache: true,
    modelBaseUrl: "https://example.invalid", ortBaseUrl: "data:text/javascript,export default globalThis.fakeOrt;#"
  };
  const clone = () => send("cloneVoice", { audio: Float32Array.of(0.25), ref: "clone:test" });
  assert.equal((await send("init", config)).type, "result");
  assert.equal((await send("loadBuiltinVoice", { name: "alba" })).type, "result");
  assert.equal(downloads, 0);
  assert.match((await clone()).error, /fetch voice BOS/);
  assert.equal((await send("loadBuiltinVoice", { name: "alba" })).type, "result");

  for (const invalid of [prefix([1, 2], "1, 2, 1"), prefix([1]), prefix([0, NaN]), prefix([0, 0])]) {
    assets.set("bos.npy", invalid);
    assert.match((await clone()).error, /fetch voice BOS/);
  }
  assert.equal(conditioned.length, 0);
  const url = config.modelBaseUrl + "/" + config.language + "/bos.npy";
  assert.equal(cache.has(url), false);
  cache.set(url, new Response(prefix([NaN, 1])));
  assets.set("bos.npy", prefix([1, 2]));
  assert.equal((await clone()).type, "result");
  assert.deepEqual(conditioned[0], { dims: [1, 2, 2], data: [1, 2, 3, 4] });
  assert.equal((await clone()).type, "result");
  assert.equal(downloads, 6);

  cache.clear();
  delete bundle.bos_before_voice_file;
  assert.equal((await send("init", config)).type, "result");
  assert.match((await clone()).error, /fetch voice BOS/);

  cache.clear();
  bundle.insert_bos_before_voice = false;
  assert.equal((await send("init", config)).type, "result");
  assert.equal((await clone()).type, "result");
  assert.deepEqual(conditioned.at(-1), { dims: [1, 1, 2], data: [3, 4] });
  assert.equal(downloads, 6);
});
