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
  assert.equal(options.redirect, "error");
  authChecks++;
  if (identity === null) throw new Error("offline");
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
