import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { EventEmitter, once } from "node:events";
import worker from "../worker/src/index.mjs";
import * as tools from "../worker/src/tools.mjs";
import { tutorProfile, tutorReply } from "../server/local-tutor.js";
import { startBridge } from "../server/tutor-bridge.js";

const message = "请讲解一般过去时。";
const reply = "I walked to school.";
const roles = ["teacher", "practice", "reviewer"];
const call = { id: "blocked", name: "list_lessons", args: {} };
const trace = [{ calls: [call], results: [{ id: call.id, name: call.name, result: { ok: true } }] }];
const injected = { model: "untrusted", args: ["untrusted"], tools: [call], maxTokens: 1 };

for (const teamRole of [undefined, "unknown", "Teacher", ["teacher"]]) {
  const input = tools.agentRequestContext({ teamRole, finalOnly: true }, message);
  assert.equal(input.finalOnly, false);
  assert.equal(input.teamRole, undefined);
}
assert.equal(tools.agentRequestContext({ finalOnly: true, trace }, message).finalOnly, true);
for (const teamRole of roles) {
  const input = tools.agentRequestContext({ teamRole, trace, earlierSteps: "previous" }, message);
  assert.equal(input.teamRole, teamRole);
  assert.equal(input.finalOnly, true);
  assert.deepEqual(input.trace, []);
  assert.equal(input.earlierSteps, "");
  assert.equal(input.message, message);
}

const gemini = { GEMINI_API_KEY: "fixture" };
const groq = { GROQ_API_KEY: "fixture" };
const originalFetch = globalThis.fetch;
const inputs = [];
const ai = { AI: { async run(model, input) {
  inputs.push({ model, ...input });
  return { response: reply, tool_calls: [{ name: call.name, arguments: {} }] };
} } };

async function check(env, teamRole, provider, stream = true) {
  inputs.length = 0;
  const response = await worker.fetch(new Request("https://worker.test/api/chat" + (stream ? "/stream" : ""), {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer test.owner.token" },
    body: JSON.stringify({ message, teamRole, finalOnly: false, ...injected })
  }), env);
  assert.equal(response.status, 200);
  const events = (await response.text()).trim().split("\n").map(JSON.parse);
  const result = events.at(-1);
  if (stream) assert.equal(result.type, "done");
  assert.equal(result.provider, provider);
  assert.equal(result.reply, reply);
  assert.deepEqual(result.toolCalls, []);
  assert.ok(events.every((event) => !event.toolCalls?.length));
  for (const input of inputs) {
    assert.equal(input.tools, undefined);
    assert.equal(input.toolConfig, undefined);
    assert.equal(input.tool_choice, undefined);
    assert.ok(!JSON.stringify(input).includes("untrusted"));
  }
}

const model = tutorProfile({}).model;
const service = { stop() {}, async run(input) {
  assert.deepEqual(input.tools, []);
  assert.equal(input.maxTokens, 384);
  assert.equal(input.messages.at(-1).content, message);
  return { model, reply, toolCalls: [] };
} };
for (const teamRole of roles) {
  const result = await tutorReply(service, tools, { teamRole, ...injected }, message, 1000);
  assert.equal(result.reply, reply);
  assert.deepEqual(result.toolCalls, []);
}
await assert.rejects(tutorReply({ run: async () => ({ model, reply, toolCalls: [call] }) },
  tools, { teamRole: "reviewer" }, message, 1000), /LOCAL_INVALID_RESULT/);

const sse = (event) => new Response("data: " + JSON.stringify(event) + "\n\n");
let socket;
class FakeSocket extends EventEmitter {
  constructor() { super(); this.readyState = 1; socket = this; }
  send(data, callback) { this.emit("sent", JSON.parse(data)); callback(); }
  terminate() { this.emit("close"); }
}
async function bridge(payload) {
  const response = once(socket, "sent", { signal: AbortSignal.timeout(2000) });
  socket.emit("message", Buffer.from(JSON.stringify({ id: randomUUID(), ...payload })));
  return (await response)[0];
}
const stop = await startBridge("TUTOR_RELAY_SECRET=" + "0".repeat(64), { Socket: FakeSocket, service });
try {
  // Even a provider that sends an unsolicited tool call alongside valid text cannot execute it.
  globalThis.fetch = async (url, options) => {
    const input = JSON.parse(options.body);
    inputs.push(input);
    if (input.contents) {
      const parts = [{ text: reply }, { functionCall: call }];
      const event = { candidates: [{ content: { parts }, finishReason: "STOP" }] };
      return url.includes("streamGenerateContent") ? sse(event) : Response.json(event);
    }
    const output = { content: reply, tool_calls: [{ id: call.id, function: { name: call.name, arguments: "{}" } }] };
    return input.stream ? sse({ choices: [{ delta: output, finish_reason: "tool_calls" }] })
      : Response.json({ choices: [{ message: output, finish_reason: "stop" }] });
  };
  for (const stream of [true, false]) {
    await check(gemini, "teacher", "gemini", stream);
    await check(groq, "practice", "groq", stream);
  }
  await check({ ARK_API_KEY: "fixture", ARK_MODEL: "fixture" }, "teacher", "doubao");
  await check({ DEEPSEEK_API_KEY: "fixture" }, "practice", "deepseek");
  await check({ CHAT_VENDOR_MODE: "free", APINEX_API_KEY: "fixture" }, "reviewer", "deepseek");

  // A tool-only stream must use a text-only fallback.
  globalThis.fetch = async (_url, options) => {
    inputs.push(JSON.parse(options.body));
    return sse({ candidates: [{ content: { parts: [{ functionCall: call }] }, finishReason: "STOP" }] });
  };
  await check({ ...gemini, ...ai }, "reviewer", "cloudflare-workers-ai");
  assert.equal(inputs.length, 2);

  const email = "owner@example.test";
  globalThis.fetch = async () => Response.json({ id: "owner", email, email_confirmed_at: "confirmed" });
  let forwarded;
  let forged = false;
  const relay = {
    ...ai, TUTOR_OWNER_EMAIL: email, TUTOR_RELAY_SECRET: "0".repeat(64),
    TUTOR_RELAY: { idFromName: (name) => name, get: () => ({
      async fetch(_url, options) {
        forwarded = JSON.parse(options.body);
        const { result } = await bridge(forwarded);
        return Response.json(forged ? { ...result, toolCalls: [call] } : result);
      }
    }) }
  };
  for (const role of roles) {
    await check(relay, role, "local-qwen");
    assert.equal(forwarded.body.teamRole, role);
    assert.equal(forwarded.body.finalOnly, true);
    assert.deepEqual(forwarded.body.trace, []);
    assert.ok(!JSON.stringify(forwarded).includes("untrusted"));
  }
  for (const bad of [{ teamRole: "other" }, { model: "dual" }, { args: ["other"] }]) {
    const response = await bridge({ ...forwarded, body: { ...forwarded.body, ...bad } });
    assert.equal(response.error, "UNAVAILABLE");
  }
  forged = true;
  await check(relay, "teacher", "cloudflare-workers-ai");
} finally {
  stop();
  globalThis.fetch = originalFetch;
}
console.log("Team text-only permissions passed for cloud providers, fallback, local tutor and mobile bridge.");
