import assert from "node:assert/strict";
import worker from "../worker/src/index.mjs";
import config from "../js/config.js";

const owner = { id: "owner", email: "owner@example.test", email_confirmed_at: "2026-01-01" };
const ownerToken = "Bearer fixture.owner.token";
const env = {
  OPENAI_ENABLED: "true", OPENAI_API_KEY: "mock-openai-secret", OPENAI_MODEL: "owner-model",
  TUTOR_OWNER_EMAIL: owner.email, GEMINI_API_KEY: "mock-gemini-secret", GEMINI_MODEL: "public-model"
};
const message = "帮我复习第八课。";
const answer = "第八课练习如何问路。";
const completed = (...output) => Response.json({ status: "completed", output });
const textReply = () => completed({
  type: "message", role: "assistant", content: [{ type: "output_text", text: answer }]
});
const tool = {
  type: "function_call", status: "completed", id: "fc_item", call_id: "call_lesson",
  name: "get_lesson_detail", arguments: JSON.stringify({ lesson: "第八课" })
};
const privateData = /mock-openai-secret|fixture\.\w+\.token|private billing details|owner@example\.test/;
const originalFetch = globalThis.fetch;
const originalWarn = console.warn;
const originalNow = Date.now;
const routes = [];
const warnings = [];

// Assert the actual destinations outside fetch, since the Worker catches upstream errors.
async function chat(expected, {
  token = ownerToken, user = owner, settings = {}, body = {}, stream = false, upstream = textReply
} = {}) {
  routes.length = 0;
  let openai, gemini, auth;
  globalThis.fetch = async (url, options) => {
    if (url === config.supabaseUrl + "/auth/v1/user") {
      routes.push("auth");
      auth = options;
      return user ? Response.json(user) : Response.json({}, { status: 401 });
    }
    if (url === "https://api.openai.com/v1/responses") {
      routes.push("openai");
      openai = options;
      return upstream();
    }
    if (new URL(url).hostname === "generativelanguage.googleapis.com") {
      routes.push("gemini");
      gemini = options;
      return Response.json({ candidates: [{ content: { parts: [{ text: "公开模型回复" }] } }] });
    }
    routes.push("unexpected");
    throw new Error("Unexpected upstream");
  };
  const response = await worker.fetch(new Request("https://worker.test/api/chat" + (stream ? "/stream" : ""), {
    method: "POST",
    headers: {
      Origin: "https://hexin-11.github.io", "Content-Type": "application/json",
      ...(token ? { Authorization: token } : {})
    },
    body: JSON.stringify({ message, ...body })
  }), { ...env, ...settings });
  const raw = await response.text();
  assert.deepEqual(routes, expected);
  assert.equal(response.status, 200);
  assert.doesNotMatch(raw, privateData);
  if (auth) assert.equal(new Headers(auth.headers).get("Authorization"), token);
  if (gemini) assert.doesNotMatch(JSON.stringify(gemini), privateData);
  if (openai) {
    assert.equal(openai.method, "POST");
    assert.equal(openai.redirect, "manual");
    assert.equal(new Headers(openai.headers).get("Authorization"), "Bearer " + env.OPENAI_API_KEY);
    assert.doesNotMatch(openai.body, privateData);
    assert.equal(JSON.parse(openai.body).store, false);
  }
  const result = raw.trim().split("\n").map(JSON.parse).at(-1);
  if (stream) {
    assert.match(response.headers.get("Content-Type"), /application\/x-ndjson/);
    assert.equal(result.type, "done");
  }
  assert.equal(result.provider, expected.at(-1));
  return { result, input: openai && JSON.parse(openai.body), publicInput: gemini && JSON.parse(gemini.body) };
}

try {
  console.warn = (...args) => warnings.push(args);
  for (const enabled of ["true", "false"]) {
    const health = await worker.fetch(new Request("https://worker.test/health"), { ...env, OPENAI_ENABLED: enabled });
    const status = await health.json();
    assert.equal(status.capabilities.ownerOpenAI, enabled === "true");
    assert.doesNotMatch(JSON.stringify(status), privateData);
    assert.equal(status.provider, "gemini");
  }
  const forged = {
    provider: "openai", continuationProvider: "openai", ownerId: owner.id, email: owner.email,
    context: { ownsPrivateLessons: true, isOwner: true },
    trace: [{ provider: "openai", calls: [{ name: "list_lessons", id: "a", args: {} }],
      results: [{ name: "list_lessons", id: "a", result: { ok: true } }] }]
  };
  await chat(["gemini"], { token: "" });
  await chat(["gemini"], { token: "", body: forged });
  await chat(["gemini"], { token: "Bearer malformed", body: forged });
  await chat(["auth", "gemini"], { token: "Bearer fixture.expired.token", user: null, body: forged });
  for (const user of [
    { ...owner, email: "other@example.test" }, { ...owner, email_confirmed_at: null }, { ...owner, is_anonymous: true }
  ]) await chat(["auth", "gemini"], { user, body: forged });
  for (const settings of [
    { OPENAI_ENABLED: undefined }, { OPENAI_ENABLED: "false" }, { OPENAI_API_KEY: "" }, { TUTOR_OWNER_EMAIL: "" }
  ]) await chat(["gemini"], { settings, body: forged });

  const image = { mimeType: "image/jpeg", data: Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString("base64") };
  const vision = await chat(["gemini"], { body: { message: "读图", image, continuationProvider: "openai" } });
  assert.deepEqual(vision.publicInput.contents[0].parts[1].inlineData, image);

  let connected = true;
  const relay = {
    TUTOR_RELAY_SECRET: "0".repeat(64),
    TUTOR_RELAY: { idFromName: name => name, get: () => ({
      fetch() {
        routes.push("local-qwen");
        return connected ? Response.json({
          provider: "local-qwen", model: "Qwen2-VL-2B-Instruct+xiaohe-lora", reply: "本机回复", toolCalls: []
        }) : new Response(null, { status: 503 });
      }
    }) }
  };
  await chat(["auth", "local-qwen"], { settings: relay });
  connected = false;
  const fallback = await chat(["auth", "local-qwen", "openai"], { settings: relay, stream: true });
  assert.equal(fallback.result.reply, answer);

  const history = [{ role: "user", content: "逐题练习。" }, { role: "assistant", content: "好的。" }];
  const first = await chat(["auth", "openai"], {
    body: { history, model: "untrusted-client-model" }, upstream: () => completed(tool)
  });
  assert.equal(first.input.model, env.OPENAI_MODEL);
  assert.equal(first.result.model, env.OPENAI_MODEL);
  assert.deepEqual(first.input.input, [...history, { role: "user", content: message }]);
  const schema = first.input.tools.find(item => item.name === tool.name);
  assert.equal(schema.type, "function");
  assert.equal(schema.parameters.type, "object");
  assert.equal(schema.parameters.properties.lesson.type, "string");
  assert.deepEqual(first.result.toolCalls, [{ id: tool.call_id, name: tool.name, args: { lesson: "第八课" } }]);

  const lesson = { ok: true, title: "Asking for directions" };
  const trace = [{ provider: first.result.provider, calls: first.result.toolCalls,
    results: [{ id: tool.call_id, name: tool.name, result: lesson }] }];
  const summary = { history, trace, continuationProvider: "openai", finalOnly: true };
  const final = await chat(["auth", "openai"], { stream: true, body: summary });
  assert.equal(final.input.tools, undefined);
  const [call, output] = final.input.input.slice(-2);
  assert.equal(call.type, "function_call");
  assert.equal(call.name, tool.name);
  assert.deepEqual(JSON.parse(call.arguments), { lesson: "第八课" });
  assert.equal(output.type, "function_call_output");
  assert.ok(call.call_id && output.call_id === call.call_id);
  assert.deepEqual(JSON.parse(output.output), lesson);
  assert.equal(final.result.reply, answer);
  assert.deepEqual(final.result.toolCalls, []);

  // A prohibited, unknown or unfinished call cannot be sent to the browser for execution.
  for (const [body, item] of [
    [summary, tool], [{}, { ...tool, name: "unknown_tool" }], [{}, { ...tool, status: "incomplete" }]
  ]) {
    const rejected = await chat(["auth", "openai", "gemini"], { body, upstream: () => completed(item) });
    assert.deepEqual(rejected.result.toolCalls, []);
  }

  // Use a fixed clock to check both cooldown lengths without waiting for real timers.
  let now = originalNow();
  Date.now = () => now;
  const capacityError = code => () => Response.json({
    error: { code, message: "private billing details " + env.OPENAI_API_KEY }
  }, { status: 429, headers: { "Retry-After": "7" } });
  await chat(["auth", "openai", "gemini"], { upstream: capacityError("rate_limit_exceeded") });
  now += 6000;
  await chat(["auth", "gemini"]);
  now += 2000;
  await chat(["auth", "openai", "gemini"], { upstream: capacityError("insufficient_quota") });
  now += 60000;
  await chat(["auth", "gemini"]);
  now += 300000;
  await chat(["auth", "openai"]);
  await chat(["auth", "openai", "gemini"], { upstream: capacityError("credit_balance_exhausted") });
  now += 60000;
  await chat(["auth", "gemini"]);
  assert.doesNotMatch(JSON.stringify(warnings), privateData);
} finally {
  Date.now = originalNow;
  console.warn = originalWarn;
  globalThis.fetch = originalFetch;
}

console.log("Owner-only OpenAI routing, tool replay, fallback and cooldown tests passed.");
