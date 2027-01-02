"use strict";

const assert = require("node:assert/strict");
const { once } = require("node:events");
const fs = require("node:fs");
const { test } = require("node:test");
const tutor = require("../server/local-tutor");

async function start(t, configured) {
  const originalEnv = process.env;
  process.env = { GEMINI_API_KEY: configured ? "fixture-key" : "", GEMINI_MODEL: "gemini-test",
    OPENAI_ENABLED: "true", OPENAI_API_KEY: "fixture-private", GROQ_API_KEY: "fixture-other" };
  process.argv.push("--local-tutor");
  t.after(() => {
    process.env = originalEnv;
    process.argv.pop();
    delete require.cache[require.resolve("../server/server")];
  });
  const exists = fs.existsSync;
  t.mock.method(fs, "existsSync", file => !String(file).endsWith(".env.local") && exists(file));
  t.mock.method(tutor, "hasTutorAdapters", () => configured);
  const calls = [];
  const model = tutor.tutorProfile().model;
  t.mock.method(tutor, "pythonService", () => ({
    stop() {},
    async run({ messages }) {
      calls.push("local");
      if (JSON.stringify(messages).includes("offline")) throw new Error("offline");
      return { model, reply: "Local" };
    }
  }));
  const request = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push(new URL(url).hostname === "generativelanguage.googleapis.com" &&
      !new Headers(options.headers).has("authorization") && !options.body.includes("fixture-token")
      ? "gemini" : "unexpected upstream or credential");
    const data = { candidates: [{ finishReason: "STOP", content: { parts: [{ text: "Gemini" }] } }] };
    return url.includes(":streamGenerateContent") ? new Response("data: " + JSON.stringify(data) + "\n\n")
      : Response.json(data);
  });
  const { server } = require("../server/server");
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = "http://127.0.0.1:" + server.address().port + "/api/chat";
  const list = await request(base + "/models");
  assert.equal(list.status, 200);
  assert.match(list.headers.get("Cache-Control"), /no-store/);
  assert.deepEqual(await list.json(), { models: configured ? [{ id: "gemini", model: "gemini-test" }, { id: "local", model }] : [] });
  return async (stream, modelChoice, expected, upstream = [], body = {}, status = 200) => {
    calls.length = 0;
    const result = await request(base + (stream ? "/stream" : ""), {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer fixture-token" },
      body: JSON.stringify({ message: "Hello", modelChoice, ...body })
    });
    const raw = await result.text();
    assert.deepEqual(calls, upstream);
    assert.doesNotMatch(raw, /fixture-/);
    assert.equal(result.status, status, raw);
    const last = JSON.parse(raw.trim().split("\n").at(-1));
    assert.equal(status === 200 ? last.provider : last.error, expected);
    if (stream && status === 200) assert.equal(last.type, "done");
  };
}

test("Local server honors explicit selections and only falls back in auto mode", async t => {
  const chat = await start(t, true);
  for (const stream of [false, true]) {
    await chat(stream, undefined, "local-qwen", ["local"]);
    await chat(stream, "local", "local-qwen", ["local"]);
    await chat(stream, "gemini", "gemini", ["gemini"], { continuationProvider: "groq" });
    await chat(stream, "local", "MODEL_UNAVAILABLE", ["local"], { message: "offline" }, 503);
    await chat(stream, "auto", "gemini", ["local", "gemini"], { message: "offline" });
    await chat(stream, "local", "MODEL_UNAVAILABLE", [], { message: "删除课程" }, 503);
    await chat(stream, "local", "MODEL_IMAGE_UNSUPPORTED", [], { image: { mimeType: "image/jpeg", data: "/9j/2Q==" } }, 400);
    await chat(stream, ["gemini"], "INVALID_MODEL_CHOICE", [], {}, 400);
  }
});

test("Worker-only models cannot use local credentials or fall back to a local model", async t => {
  const chat = await start(t, true);
  const remote = ["openai", "gpt-6.3-astra", "gpt-6.2-sol", "gpt-6.1-terra",
    "gpt-5.4-mini", "gpt-5.4", "gpt-5.4-nano", "cloudflare-workers-ai"];
  for (const stream of [false, true]) {
    for (const id of remote) {
      await chat(stream, id, "MODEL_UNAVAILABLE", [], {}, 503);
    }
  }
});

test("Unconfigured local server lists no selectable models", async t => {
  const chat = await start(t, false);
  for (const stream of [false, true]) {
    for (const id of ["gemini", "local"]) await chat(stream, id, "MODEL_UNAVAILABLE", [], {}, 503);
  }
});
