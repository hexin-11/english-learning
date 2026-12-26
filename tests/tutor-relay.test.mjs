import assert from "node:assert/strict";
import worker, { TutorRelay } from "../worker/src/index.mjs";
import config from "../js/config.js";

const origin = "https://hexin-11.github.io";
const key = "0".repeat(64);
const model = "Qwen2-VL-2B-Instruct+xiaohe-lora";
const largeModel = "Qwen2-VL-7B-Instruct+xiaohe-lora";
const dualModel = "Qwen2-VL-2B+7B-Instruct+xiaohe-lora";
const token = "Bearer fixture.owner.token";
const testEmail = "tutor@example.com";
const session = { id: "teacher", email: testEmail, email_confirmed_at: new Date().toISOString() };
const baseUrl = "https://worker.example/";
let identity = session;
let sent = 0;
let fallback = 0;
let authChecks = 0;
let respond = true;
let connected = true;
let result;
globalThis.WebSocketRequestResponsePair = class { constructor(a, b) { assert.equal(a + b, "pingpong"); } };
const ws = {
  readyState: 1,
  send(message) {
    sent++;
    assert.ok(!message.includes("fixture.owner.token") && !message.includes(key));
    const { id, task, body, timeout } = JSON.parse(message);
    assert.equal(task, body.message);
    assert.ok(!("model" in body || "adapter" in body || "args" in body));
    assert.ok(timeout <= 45000);
    if (!respond) return;
    const value = { provider: "local-qwen", model, toolCalls: [], reply: "英式发音", ...result };
    // A late message or a response on another connection cannot resolve this call.
    relay.webSocketMessage({}, JSON.stringify({ id, result: {} }));
    relay.webSocketMessage(this, JSON.stringify({ id: "stale", result: {} }));
    relay.webSocketMessage(this, JSON.stringify({ id, result: value }));
  }
};
const relay = new TutorRelay({
  getWebSockets: () => connected ? [ws] : [],
  setWebSocketAutoResponse() {}
});
const env = {
  TUTOR_RELAY_SECRET: key, TUTOR_OWNER_EMAIL: testEmail,
  TUTOR_RELAY: { idFromName: (name) => name, get: () => ({
    fetch: (url, init) => relay.fetch(new Request(url, init))
  }) },
  AI: { async run(_model, input) {
    fallback++;
    assert.ok(!JSON.stringify(input).includes("fixture.owner.token"));
    return { response: "cloud" };
  } }
};
globalThis.fetch = async (url, options) => {
  assert.equal(url, config.supabaseUrl + "/auth/v1/user");
  assert.equal(options.headers.Authorization, token);
  assert.equal(options.redirect, "manual");
  authChecks++;
  if (identity === null) throw new Error("offline");
  if (identity === "redirect") return Response.redirect("https://example.org/untrusted", 302);
  return Response.json(identity);
};
const call = (data = {}, authorization = token) => worker.fetch(new Request(baseUrl + "api/chat/stream", {
  method: "POST", headers: { Origin: origin, Authorization: authorization, "Content-Type": "application/json" },
  body: JSON.stringify({ message: "我喜欢什么发音？", ...data })
}), env).then((r) => r.json());
const check = (secret) => worker.fetch(new Request(baseUrl + "api/tutor/check", {
  method: "POST", headers: { Authorization: "Bearer " + secret }
}), env);
const preflight = await worker.fetch(new Request(baseUrl + "api/chat/stream", {
  method: "OPTIONS", headers: { Origin: origin }
}), env);
assert.match(preflight.headers.get("Access-Control-Allow-Headers"), /Authorization/);
assert.equal((await check("wrong")).status, 403);
assert.equal((await worker.fetch(new Request(baseUrl + "api/tutor/connect"), env)).status, 403);
assert.equal((await call({ context: { ownsPrivateLessons: true } }, "")).reply, "cloud");
assert.equal(authChecks, 0);
for (identity of [{ ...session, email: "student@example.com" }, { ...session, email_confirmed_at: null }, null]) {
  assert.equal((await call()).reply, "cloud");
}
identity = session;
assert.equal((await call({ context: { requestIntent: { explicitAction: true } } })).reply, "cloud");
assert.equal(sent, 0);
const answer = await call({ model: "dual", adapter: "other", args: ["other.py"] });
assert.equal(answer.provider, "local-qwen");
assert.equal(answer.model, model);
assert.equal(answer.type, "done");
for (const selected of [largeModel, dualModel]) {
  result = { model: selected, reply: "", toolCalls: [{ id: "one", name: "list_lessons", args: {} }] };
  const toolAnswer = await call();
  assert.equal(toolAnswer.model, selected);
  assert.equal(toolAnswer.toolCalls[0].name, "list_lessons");
  assert.equal((await (await check(key)).json()).model, selected);
  result.toolCalls[0].name = "delete_lesson";
  assert.equal((await call()).reply, "cloud");
  result = { model: selected + "-other" };
  assert.equal((await call()).reply, "cloud");
}
result = null;
connected = false;
assert.equal((await call()).reply, "cloud");
connected = true;
assert.equal((await check(key)).status, 200);
respond = false;
const waiting = call();
await new Promise((resolve) => setImmediate(resolve));
assert.ok(relay.waiting);
assert.equal((await call()).reply, "cloud");
relay.disconnect(ws);
assert.equal((await waiting).reply, "cloud");
assert.equal(relay.waiting, null);
assert.equal(fallback, 12);
console.log("Authenticated tutor routing, connection isolation, read-only and failover tests passed.");

const voiceId = "ab".repeat(32);
const provider = "local-qwen-voice";
const prepare = { action: "prepare", audio: Buffer.alloc(480000, 27).toString("base64") };
const speak = { action: "speak", voiceId, text: "It’s a beautiful day!" };
const prepared = { provider, action: "prepare", voiceId, transcript: "Here is my reference." };
const spoken = { provider, action: "speak", audio: Buffer.alloc(1440000).toString("base64") };
const ready = { provider, action: "check", ready: true };
const voice = (body, headers = {}) => worker.fetch(new Request(baseUrl + "api/voice", {
  method: "POST", headers: { Origin: origin, Authorization: token, "Content-Type": "application/json", ...headers },
  body: typeof body === "string" ? body : JSON.stringify(body)
}), env);
const voiceCheck = (authorization) => worker.fetch(new Request(baseUrl + "api/tutor/voice-check", {
  method: "POST", headers: { Authorization: authorization }, body: JSON.stringify(speak)
}), env);
const beforeVoice = sent;
const voicePreflight = await worker.fetch(new Request(baseUrl + "api/voice", {
  method: "OPTIONS", headers: { Origin: origin }
}), env);
assert.equal(voicePreflight.status, 204);
assert.equal(voicePreflight.headers.get("Access-Control-Allow-Origin"), origin);
assert.match(voicePreflight.headers.get("Access-Control-Allow-Headers"), /Authorization/);
assert.equal((await worker.fetch(new Request(baseUrl + "api/voice"), env)).status, 405);
assert.equal((await voiceCheck(token)).status, 403);
assert.equal((await voiceCheck("Bearer wrong")).status, 403);
assert.equal((await voice(speak, { Origin: "https://example.net" })).status, 403);
assert.equal((await voice(speak, { Origin: "null" })).status, 403);
assert.equal((await voice(speak, { Authorization: "Bearer " + key })).status, 403);
const authorize = { action: "authorize" };
for (identity of [{ ...session, is_anonymous: true }, { ...session, email: "other@example.org" },
  { ...session, email_confirmed_at: null }, "redirect", null]) {
  assert.equal((await voice(speak)).status, 403);
  assert.equal((await voice(authorize)).status, 403);
}
identity = session;
connected = false;
const grant = await voice(authorize);
assert.equal(grant.status, 200);
assert.equal(grant.headers.get("Cache-Control"), "no-store");
assert.deepEqual(await grant.json(), { action: "authorize", ownerId: session.id });
assert.equal(sent, beforeVoice, "voice authorization cannot contact the desktop");
connected = true;
assert.equal((await voice(prepare, { "Content-Type": "text/plain" })).status, 415);
assert.equal((await voice(speak, { "Content-Length": "650000" })).status, 413);
assert.equal((await voice(" ".repeat(650000))).status, 413);
for (const body of [
  "{bad", null, { action: "check" }, { ...authorize, audio: prepare.audio }, { ...authorize, text: "Hi" },
  { ...speak, args: [] }, { ...prepare, path: "voice.wav" },
  { ...speak, voiceId: voiceId.toUpperCase() }, { ...speak, voiceId: "../test" },
  ...["", "词典", "hello\nworld", "abc\0", "<script>x</script>", "X".repeat(281)].map((text) => ({ ...speak, text })),
  ...[143998, 144001, 480002].map((bytes) => ({ ...prepare, audio: Buffer.alloc(bytes).toString("base64") })),
  { ...prepare, audio: prepare.audio.slice(0, -1) + "!" },
  { ...prepare, audio: prepare.audio.slice(0, -3) + "B==" }
]) assert.equal((await voice(body)).status, 400);
assert.equal(sent, beforeVoice);

let envelope;
let desktopReply = ready;
ws.send = function(message) {
  sent++;
  envelope = JSON.parse(message);
  if (desktopReply) relay.webSocketMessage(this, JSON.stringify({ id: envelope.id, result: desktopReply }));
};
const probe = await voiceCheck("Bearer " + key);
assert.deepEqual(await probe.json(), ready);
assert.deepEqual(envelope, { id: envelope.id, kind: "voice", timeout: 90000, body: { action: "check" } });
assert.equal(probe.headers.get("Cache-Control"), "no-store");
desktopReply = prepared;
for (const audio of [prepare.audio, Buffer.alloc(144000).toString("base64"), Buffer.alloc(144002).toString("base64")]) {
  const body = { action: "prepare", audio };
  const response = await voice(body);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), origin);
  assert.deepEqual(await response.json(), prepared);
  assert.deepEqual(envelope, { id: envelope.id, kind: "voice", timeout: 90000, body });
}
desktopReply = spoken;
assert.deepEqual(await (await voice(speak)).json(), spoken);
assert.deepEqual(envelope.body, speak);
desktopReply = { error: "VOICE_NOT_FOUND" };
const missing = await voice(speak);
assert.equal(missing.status, 404);
assert.deepEqual(await missing.json(), desktopReply);
assert.equal((await voice(prepare)).status, 503);
for (desktopReply of [{ ...prepared, transcript: "X".repeat(601) }, { ...prepared, path: "temp" }, spoken]) {
  assert.equal((await voice(prepare)).status, 503);
}
for (desktopReply of [prepared, { ...spoken, audio: "bad" }, { error: "private model message" }]) {
  const failed = await voice(speak);
  assert.equal(failed.status, 503);
  assert.deepEqual(await failed.json(), { error: "VOICE_UNAVAILABLE" });
}
connected = false;
assert.equal((await voice(speak)).status, 503);
assert.equal((await voiceCheck("Bearer " + key)).status, 503);
connected = true;
desktopReply = null;
const processing = voice(speak);
await new Promise((resolve) => setImmediate(resolve));
assert.equal((await voice(speak)).status, 503);
assert.equal((await call()).reply, "cloud");
relay.disconnect(ws);
assert.equal((await processing).status, 503);
assert.equal(relay.waiting, null);
const realTimer = globalThis.setTimeout;
try {
  let observedTimeout;
  globalThis.setTimeout = (fn, delay, ...args) => {
    if (delay < 10000) return realTimer(fn, delay, ...args);
    observedTimeout = delay;
    return realTimer(fn, 0, ...args);
  };
  assert.equal((await voice(speak)).status, 503);
  assert.equal(observedTimeout, 90000);
  assert.equal(relay.waiting, null);
} finally {
  globalThis.setTimeout = realTimer;
}
assert.equal(fallback, 13, "no voice or reference data should be sent to chat providers");
console.log("Voice relay authorization, strict sizes, response filtering, concurrency and disconnect tests passed.");
