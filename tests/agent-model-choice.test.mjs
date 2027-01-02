import assert from "node:assert/strict";
import worker from "../worker/src/index.mjs";
import config from "../js/config.js";

const owner = { id: "owner-id", email: "owner@example.test", email_confirmed_at: "2026-12-12" };
const token = "Bearer fixture.owner.token";
const origin = "https://hexin-11.github.io";
const privateData = /owner@example|owner-id|fixture\.owner\.token|fixture-secret|private billing/i;
const requests = [];
const env = {
  GEMINI_MODEL: "gemini-test", GEMINI_API_KEY: "fixture-secret",
  OPENAI_ENABLED: "true", OPENAI_MODEL: "owner-default", OPENAI_API_KEY: "fixture-secret",
  TUTOR_OWNER_EMAIL: owner.email, TUTOR_RELAY_SECRET: "0".repeat(64),
  TUTOR_RELAY: { idFromName: name => name, get: () => ({
    fetch() {
      requests.push("local");
      return connected ? Response.json({
        provider: "local-qwen", model: "Qwen2-VL-7B-Instruct+xiaohe-lora", reply: "Local", toolCalls: []
      }) : new Response(null, { status: 503 });
    }
  }) },
  WORKERS_AI_MODEL: "workers-test",
  AI: { async run(model) { requests.push(model); return { response: "Workers" }; } },
  GROQ_API_KEY: "fixture-secret"
};
let connected = true;
let user = owner;
let upstream;
let openaiInput;
const gpt6Choices = ["gpt-6.3-astra", "gpt-6.2-sol", "gpt-6.1-terra"];
const openaiChoices = [...gpt6Choices, "gpt-5.4-mini", "gpt-5.4", "gpt-5.4-nano"];
const publicModels = [{ id: "gemini", model: "gemini-test" }, { id: "cloudflare-workers-ai", model: "workers-test" }];
const originalFetch = globalThis.fetch;
const image = { mimeType: "image/jpeg", data: Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString("base64") };

async function call(expected, {
  list = false, stream = false, choice, body = {}, auth = token, from = origin, settings = {}, status = 200, error
} = {}) {
  requests.length = 0;
  openaiInput = undefined;
  const response = await worker.fetch(new Request("https://worker.test/api/chat" + (list ? "/models" : stream ? "/stream" : ""), {
    method: list ? "GET" : "POST",
    headers: { Origin: from, "Content-Type": "application/json", ...(auth ? { Authorization: auth } : {}),
      "CF-Connecting-IP": stream ? "192.0.2.2" : "192.0.2.1" },
    body: list ? undefined : JSON.stringify({ message: "Review lesson one.", modelChoice: choice, ...body })
  }), { ...env, ...settings });
  const raw = await response.text();
  assert.deepEqual(requests, expected);
  assert.equal(response.status, status);
  assert.doesNotMatch(raw, privateData);
  if (openaiInput) {
    assert.equal(openaiInput.store, false);
    assert.deepEqual(openaiInput.reasoning, gpt6Choices.includes(openaiInput.model) ? { effort: "low" } : undefined);
    assert.doesNotMatch(JSON.stringify(openaiInput), privateData);
  }
  if (list && status === 200) {
    assert.match(response.headers.get("Cache-Control"), /private, no-store/);
    assert.match(response.headers.get("Vary"), /Authorization/);
  }
  const result = raw.trim().split("\n").map(JSON.parse).at(-1);
  if (error) assert.equal(result.error, error);
  if (stream && status === 200) assert.equal(result.type, "done");
  return result;
}

try {
  globalThis.fetch = async (url, options) => {
    if (url === config.supabaseUrl + "/auth/v1/user") {
      requests.push("auth");
      return user ? Response.json(user) : new Response(null, { status: 401 });
    }
    if (url === "https://api.openai.com/v1/responses") {
      openaiInput = JSON.parse(options.body);
      requests.push(openaiInput.model);
      return upstream ? upstream() : Response.json({
        status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: "Hello" }] }]
      });
    }
    if (new URL(url).hostname === "generativelanguage.googleapis.com") {
      requests.push("gemini");
      const payload = { candidates: [{ finishReason: "STOP", content: { parts: [{ text: "Gemini" }] } }] };
      return url.includes(":streamGenerateContent") ? new Response("data: " + JSON.stringify(payload) + "\n\n")
        : Response.json(payload);
    }
    requests.push("unexpected upstream");
    throw new Error("Unexpected upstream");
  };

  const preflight = await worker.fetch(new Request("https://worker.test/api/chat/models", {
    method: "OPTIONS", headers: { Origin: origin }
  }), env);
  assert.equal(preflight.status, 204);
  assert.match(preflight.headers.get("Access-Control-Allow-Headers"), /Authorization/);
  await call([], { list: true, from: "https://untrusted.test", status: 403, error: "ORIGIN_NOT_ALLOWED" });
  assert.deepEqual(await call([], { list: true, auth: "" }), { models: publicModels });
  assert.deepEqual(await call([], { list: true, from: "null" }), { models: publicModels });
  const listing = await call(["auth"], { list: true });
  assert.deepEqual(listing.models.map(m => m.id), ["gemini", "cloudflare-workers-ai", "openai", ...openaiChoices, "local"]);
  assert.deepEqual(listing.models.filter(m => openaiChoices.includes(m.id)), openaiChoices.map(model => ({ id: model, model })));
  assert.equal(listing.models.find(m => m.id === "openai").model, env.OPENAI_MODEL);
  assert.deepEqual(await call([], { list: true, settings: { OPENAI_ENABLED: "false", TUTOR_RELAY: null } }), { models: publicModels });

  const unavailable = { status: 503, error: "MODEL_UNAVAILABLE" };
  for (user of [null, { ...owner, email: "guest@example.test" }, { ...owner, email_confirmed_at: null }, { ...owner, is_anonymous: true }]) {
    assert.deepEqual(await call(["auth"], { list: true }), { models: publicModels });
    for (const choice of ["openai", ...openaiChoices, "local"]) {
      await call(["auth"], { choice, ...unavailable, body: { ownerId: owner.id, email: owner.email } });
    }
  }
  user = owner;
  for (const choice of ["openai", ...openaiChoices, "local"]) {
    await call([], { choice, auth: "", ...unavailable });
    await call([], { choice, from: "null", ...unavailable });
  }
  for (const choice of ["", null, 1, ["gemini"], {}, "__proto__", "groq", "gpt-unlisted", "gpt-6.3", env.OPENAI_MODEL]) {
    await call([], { choice, status: 400, error: "INVALID_MODEL_CHOICE" });
  }
  await call([], { choice: "gemini", settings: { GEMINI_API_KEY: "" }, ...unavailable });
  for (const choice of openaiChoices) {
    await call([], { choice, settings: { OPENAI_ENABLED: "false" }, ...unavailable });
  }
  await call([], { choice: "cloudflare-workers-ai", settings: { AI: null }, ...unavailable });
  for (const choice of ["openai", ...openaiChoices, "local", "cloudflare-workers-ai"]) {
    await call([], { choice, stream: true, body: { image }, status: 400, error: "MODEL_IMAGE_UNSUPPORTED" });
  }
  for (const choice of ["auto", "gemini"]) {
    assert.equal((await call(["gemini"], { choice, body: { image } })).provider, "gemini");
  }
  for (const stream of [true, false]) {
    assert.equal((await call(["auth", "local"], { stream, choice: "local" })).provider, "local-qwen");
    assert.equal((await call(["gemini"], { stream, choice: "gemini" })).model, env.GEMINI_MODEL);
    assert.equal((await call(["workers-test"], { stream, choice: "cloudflare-workers-ai" })).model, env.WORKERS_AI_MODEL);
    for (const choice of ["openai", ...openaiChoices]) {
      const model = choice === "openai" ? env.OPENAI_MODEL : choice;
      const result = await call(["auth", model], { stream, choice, body: { model: "gpt-unlisted" } });
      assert.equal(result.model, model);
      assert.equal(result.provider, "openai");
      assert.ok(openaiInput.tools.some(item => item.name === "list_lessons"));
    }
  }
  const tool = { id: "list-1", name: "list_lessons", args: {} };
  const trace = [{ provider: "gemini", calls: [tool], results: [{ ...tool, result: { ok: true } }] }];
  await call(["auth", "gpt-5.4-mini"], { choice: "gpt-5.4-mini", body: { continuationProvider: "gemini", trace, finalOnly: true } });
  assert.equal(openaiInput.tools, undefined);
  assert.equal(openaiInput.input.at(-1).type, "function_call_output");
  await call([], { choice: "local", ...unavailable, body: { trace } });

  for (const choice of gpt6Choices) {
    upstream = () => Response.json({ status: "completed", output: [{
      type: "function_call", status: "completed", call_id: tool.id, name: tool.name, arguments: "{}"
    }] });
    const first = await call(["auth", choice], { choice });
    assert.deepEqual(first.toolCalls, [tool]);
    assert.equal(first.model, choice);
    upstream = null;
    const lesson = { ok: true, title: "Lesson 1" };
    const step = { provider: first.provider, calls: first.toolCalls, results: [{ ...tool, result: lesson }] };
    const final = await call(["auth", choice], {
      stream: true, choice, body: { continuationProvider: first.provider, trace: [step], finalOnly: true }
    });
    assert.equal(final.model, first.model);
    assert.equal(final.reply, "Hello");
    assert.equal(openaiInput.tools, undefined);
    const [request, output] = openaiInput.input.slice(-2);
    assert.equal(request.type, "function_call");
    assert.equal(request.name, tool.name);
    assert.equal(output.type, "function_call_output");
    assert.ok(request.call_id && output.call_id === request.call_id);
    assert.deepEqual(JSON.parse(output.output), lesson);
    upstream = () => Response.json({ error: { code: "model_not_found" } }, { status: 404 });
    await call(["auth", choice], { choice, status: 503, error: "AGENT_NOT_CONFIGURED" });
    upstream = null;
  }

  connected = false;
  await call(["auth", "local"], { choice: "local", ...unavailable });
  for (const choice of [undefined, "auto"]) {
    for (const configured of [env.OPENAI_MODEL, "gpt-5.4", undefined]) {
      const model = configured ?? "gpt-5.4-mini";
      const result = await call(["auth", "local", model], { choice, settings: { OPENAI_MODEL: configured } });
      assert.equal(result.model, model);
    }
  }
  upstream = () => Response.json({ error: { code: "insufficient_quota", message: "private billing" } }, { status: 429 });
  for (const choice of [...gpt6Choices, "gpt-5.4"]) {
    const exhausted = { choice, status: 429, error: "MODEL_CAPACITY_UNAVAILABLE" };
    await call(["auth", choice], { ...exhausted, stream: true });
    await call(["auth"], exhausted);
  }
  upstream = null;
  await call(["auth", "gpt-5.4-nano"], { choice: "gpt-5.4-nano" });
  for (let i = 0; i <= 60; i++) {
    const response = await worker.fetch(new Request("https://worker.test/api/chat/models", {
      headers: { "CF-Connecting-IP": "192.0.2.17" }
    }), env);
    assert.equal(response.status, i < 60 ? 200 : 429);
  }
} finally {
  globalThis.fetch = originalFetch;
}

console.log("Model listing, private access, pinned routing, image restrictions, tools and per-model cooldowns passed.");
