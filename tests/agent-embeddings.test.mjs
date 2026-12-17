import assert from "node:assert/strict";
import { handleRequest } from "../worker/src/index.mjs";

const inputs = [];
const env = { AI: { async run(model, input) {
  inputs.push({ model, input });
  return { data: input.text.map(() => Array(1024).fill(0.1)) };
} } };
const post = (texts, origin = "https://hexin-11.github.io", config = env) => handleRequest(new Request(
  "https://worker.test/api/embeddings", {
    method: "POST", headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ texts })
  }), config);
assert.equal((await post(["hello"], "https://example.org")).status, 403);
for (const invalid of [[], [" "], ["a".repeat(601)], [45], Array(65).fill("x"), Array(16).fill("我".repeat(400))]) {
  assert.equal((await post(invalid)).status, 400);
}
assert.equal(inputs.length, 0);
const ok = await post(["你好", "hello"]);
assert.equal(ok.status, 200);
assert.equal(ok.headers.get("cache-control"), "no-store");
assert.equal((await ok.json()).data.length, 2);
assert.deepEqual(inputs[0], { model: "@cf/baai/bge-m3", input: { text: ["你好", "hello"] } });
assert.equal((await post(["hello"], undefined, {})).status, 503);
assert.equal((await post(["hello"], undefined, { AI: { run: async () => ({ data: [[0]] }) } })).status, 503);
console.log("Embedding API validation and Cloudflare binding tests passed.");
