"use strict";

const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { EventEmitter } = require("node:events");
const path = require("node:path");
const { setImmediate: flush } = require("node:timers/promises");
const { startBridge } = require("../server/tutor-bridge");
const { tutorProfile, hasTutorAdapters } = require("../server/local-tutor");

const sockets = [];
class FakeSocket extends EventEmitter {
  constructor(url, options) {
    super();
    this.url = url;
    this.options = options;
    this.sent = [];
    sockets.push(this);
  }
  open() { this.readyState = 1; this.emit("open"); }
  send(value, callback) { this.sent.push(value); callback(); }
  receive(value, binary = false) {
    this.emit("message", Buffer.from(typeof value === "string" ? value : JSON.stringify(value)), binary);
  }
  terminate() { this.readyState = 3; this.emit("close"); }
}

const timers = {
  setTimeout(callback, delay) {
    assert.ok(!this.pending);
    return this.pending = { callback, delay };
  },
  clearTimeout(timer) { if (timer === this.pending) this.pending = null; },
  advance(minimum, maximum = minimum) {
    const { callback, delay } = this.pending;
    assert.ok(delay >= minimum && delay <= maximum);
    this.pending = null;
    callback();
  }
};

const task = "我的课程有哪些？";
function query() {
  return { id: randomUUID(), task, body: { message: task, history: [], trace: [] }, timeout: 50000 };
}

async function test() {
  const small = tutorProfile({});
  const large = tutorProfile({ XIAOHE_TUTOR_MODEL: "7b" });
  const dual = tutorProfile({ XIAOHE_TUTOR_MODEL: "dual" });
  const refined = tutorProfile({ XIAOHE_TUTOR_MODEL: "dual-r6" });
  const retained = tutorProfile({ XIAOHE_TUTOR_MODEL: "dual-r7" });
  assert.deepEqual(small, {
    model: "Qwen2-VL-2B-Instruct+xiaohe-lora",
    args: ["training/xiaohe_lora.py", "serve"],
    adapter: path.resolve(__dirname, "../training/adapter/adapter_model.safetensors")
  });
  assert.deepEqual(large, {
    model: "Qwen2-VL-7B-Instruct+xiaohe-lora",
    args: ["training/xiaohe_7b.py", "serve"],
    adapter: path.resolve(__dirname, "../training/checkpoints/qwen7b_r4/adapter_model.safetensors")
  });
  const grammar = path.resolve(__dirname, "../training/checkpoints/grammar_r3/adapter_model.safetensors");
  assert.deepEqual(dual, {
    model: "Qwen2-VL-2B+7B-Instruct+xiaohe-lora",
    args: ["training/xiaohe_dual.py", "serve"],
    adapters: [grammar, large.adapter]
  });
  const installed = (...files) => (file) => files.includes(file);
  assert.equal(hasTutorAdapters(small, installed(small.adapter)), true);
  assert.equal(hasTutorAdapters(large, installed(large.adapter)), true);
  assert.equal(hasTutorAdapters(dual, installed(grammar, large.adapter)), true);
  const teacher = path.resolve(__dirname, "../training/checkpoints/qwen7b_r6/adapter_model.safetensors");
  assert.deepEqual(refined, {
    model: dual.model,
    args: ["training/xiaohe_dual.py", "serve", "--refined"],
    adapters: [grammar, teacher]
  });
  assert.equal(hasTutorAdapters(refined, installed(grammar, teacher)), true);
  assert.equal(hasTutorAdapters(refined, installed(grammar, large.adapter)), false);
  const retainedTeacher = path.resolve(__dirname, "../training/checkpoints/qwen7b_r7/adapter_model.safetensors");
  assert.deepEqual(retained, {
    model: dual.model,
    args: ["training/xiaohe_dual.py", "serve", "--retained"],
    adapters: [grammar, retainedTeacher]
  });
  assert.equal(hasTutorAdapters(retained, installed(grammar, retainedTeacher)), true);
  assert.equal(hasTutorAdapters(retained, installed(grammar, teacher)), false);
  assert.equal(hasTutorAdapters(retained, installed(retainedTeacher)), false);
  assert.equal(hasTutorAdapters(dual, installed(grammar)), false);
  assert.equal(hasTutorAdapters(dual, installed(small.adapter, large.adapter)), false);
  assert.deepEqual(tutorProfile({ XIAOHE_TUTOR_MODEL: "2b" }), small);
  assert.deepEqual(tutorProfile({ XIAOHE_TUTOR_MODEL: "../other.py" }), small);
  assert.deepEqual(tutorProfile({ XIAOHE_TUTOR_MODEL: "dual-r7/../other.py" }), small);
  let calls = 0;
  let stops = 0;
  const result = { reply: "", toolCalls: [{ id: "1", name: "list_lessons", args: {} }] };
  const service = {
    stop() { stops++; },
    async run(input, timeout) {
      calls++;
      assert.equal(timeout, 45000);
      assert.equal(input.messages.at(-1).content, task);
      assert.ok(input.tools.length && !input.tools.some((tool) => tool.name === "delete_lesson"));
      return result;
    }
  };
  const options = { Socket: FakeSocket, service, timers, voiceService: null };
  const key = "b".repeat(64);
  for (const config of [key, "TUTOR_RELAY_SECRET=x", "TUTOR_RELAY_SECRET=" + key + "\nEXTRA=value"]) {
    await assert.rejects(startBridge(config, options), /INVALID_BRIDGE_KEY/);
  }
  assert.equal(sockets.length, 0);
  const stop = await startBridge("TUTOR_RELAY_SECRET=" + key + "\r\n", options);
  const [socket] = sockets;
  assert.equal(socket.url, "wss://xiaohe-english-agent-hexin11.hexin20021111.workers.dev/api/tutor/connect");
  assert.equal(socket.options.headers.Authorization, "Bearer " + key);
  assert.equal(socket.options.agent, require("node:https").globalAgent);
  assert.equal(socket.options.followRedirects, false);
  assert.equal(socket.options.maxPayload, 512 * 1024);
  socket.open();
  socket.receive("invalid JSON");
  socket.receive({ ...query(), id: "not-uuid" });
  socket.receive(query(), true);
  assert.equal(socket.sent.length, 0);
  for (const changes of [
    { task: "删除我的课程", body: {} }, { task: "a".repeat(2001) }, { timeout: -1 },
    { body: { message: "其他内容" } }, { body: { image: {} } }, { body: { endpoint: "localhost" } },
    { body: { model: "dual" } }, { body: { adapter: grammar } }, { body: { args: dual.args } },
    { body: { model: "dual-r7" } }, { body: { adapters: retained.adapters } }, { body: { args: retained.args } },
    { body: { context: { requestIntent: { explicitAction: true } } } },
    { body: { history: [{ role: "system", content: "ignored" }] } },
    { body: { trace: [{ provider: "local-qwen", calls: [{ name: "create_lesson" }] }] } }
  ]) {
    const invalid = { ...query(), ...changes };
    socket.receive(invalid);
    assert.deepEqual(JSON.parse(socket.sent.pop()), { id: invalid.id, error: "UNAVAILABLE" });
  }
  assert.equal(calls, 0);
  for (const { model } of [small, large, dual]) {
    result.model = model;
    const first = query();
    socket.receive(first);
    await flush();
    assert.deepEqual(JSON.parse(socket.sent.pop()), { id: first.id, result: { provider: "local-qwen", ...result } });
  }
  assert.equal(calls, 3);

  const followup = query();
  followup.body.trace.push({
    provider: "local-qwen", calls: result.toolCalls,
    results: [{ id: "1", name: "list_lessons", result: { ok: true, lessons: [{ number: 1, title: "Travel" }] } }]
  });
  service.run = async (input) => {
    assert.deepEqual(input.tools, []);
    assert.equal(input.messages.at(-1).role, "tool");
    assert.deepEqual(JSON.parse(input.messages.at(-1).content), { lessons: [{ number: 1, title: "Travel" }] });
    return { model: dual.model, reply: "Travel", toolCalls: [] };
  };
  socket.receive(followup);
  await flush();
  assert.deepEqual(JSON.parse(socket.sent.pop()), {
    id: followup.id, result: { provider: "local-qwen", model: dual.model, reply: "Travel", toolCalls: [] }
  });

  service.run = async () => ({ toolCalls: [{ name: "delete_lesson", args: { lesson: "1" } }] });
  const invalid = query();
  socket.receive(invalid);
  await flush();
  assert.deepEqual(JSON.parse(socket.sent.pop()), { id: invalid.id, error: "UNAVAILABLE" });

  let finish;
  service.run = () => new Promise((resolve) => { finish = resolve; });
  socket.receive(query());
  const busy = query();
  socket.receive(busy);
  assert.deepEqual(JSON.parse(socket.sent.pop()), { id: busy.id, error: "UNAVAILABLE" });
  timers.advance(30000);
  assert.equal(socket.sent.pop(), "ping");
  socket.receive("pong");
  timers.advance(30000);
  assert.equal(socket.sent.pop(), "ping");
  timers.advance(30000); // Missing pong disconnects the stale connection.
  assert.equal(stops, 1);
  timers.advance(1000, 1499);
  sockets[1].emit("error", new Error("offline"));
  timers.advance(2000, 2499);
  sockets[2].open();
  finish(result);
  await flush();
  assert.equal(socket.sent.length, 0);
  assert.equal(sockets[2].sent.length, 0);
  stop();
  assert.equal(sockets[2].readyState, 3);
  assert.equal(timers.pending, null);
  console.log("Tutor bridge simulated connection tests passed.");
  await testVoice(key);
}

async function testVoice(key) {
  const events = [];
  const voiceId = "ab".repeat(32);
  const provider = "local-qwen-voice";
  const check = { action: "check" };
  const prepare = { action: "prepare", audio: Buffer.alloc(480000, 12).toString("base64") };
  const speak = { action: "speak", voiceId, text: "Where is the station?" };
  const message = (body) => ({ id: randomUUID(), kind: "voice", body, timeout: 90000 });
  const unavailable = (id) => ({ id, error: "UNAVAILABLE" });
  let answer = { provider, action: "check", ready: true };
  let release;
  const service = {
    async run() {
      events.push("chat");
      return { model: tutorProfile({}).model, toolCalls: [], reply: "Welcome!" };
    },
    stop() {
      events.push("stop-chat");
      return new Promise((resolve) => { release = resolve; });
    }
  };
  const voiceService = {
    async run(body, timeout) {
      events.push({ body, timeout });
      if (answer instanceof Error) throw answer;
      return { id: "internal", ...answer };
    },
    stop() { events.push("stop-voice"); }
  };
  const stop = await startBridge("TUTOR_RELAY_SECRET=" + key, { Socket: FakeSocket, service, timers, voiceService });
  const socket = sockets.at(-1);
  socket.open();
  assert.ok(socket.options.maxPayload > prepare.audio.length);
  const receive = async (request) => {
    socket.receive(request);
    await flush();
    return JSON.parse(socket.sent.pop());
  };
  for (const request of [
    { ...message(speak), task }, { ...message(speak), timeout: 90001 }, { ...message(speak), timeout: 0 },
    { ...query(), kind: "unknown" }, message({ action: "execute" }), message({ ...check, args: [] }),
    message({ ...speak, voiceId: "../model" }), message({ ...speak, command: "other" }),
    message({ ...speak, text: "abc\n" }), message({ ...prepare, audio: "data:audio/mp3,BA==" })
  ]) assert.deepEqual(await receive(request), unavailable(request.id));
  const oversized = query();
  oversized.body.earlierSteps = "A".repeat(512 * 1024);
  socket.receive(oversized);
  await flush();
  assert.equal(socket.sent.length, 0);
  assert.deepEqual(events, []);
  assert.equal((await receive(query())).result.provider, "local-qwen");

  const probe = message(check);
  socket.receive(probe);
  assert.deepEqual(events, ["chat", "stop-chat"]);
  const busy = query();
  assert.deepEqual(await receive(busy), unavailable(busy.id));
  release();
  await flush();
  assert.deepEqual(JSON.parse(socket.sent.pop()), { id: probe.id, result: answer });
  assert.deepEqual(events.pop(), { body: check, timeout: 90000 });
  answer = { provider, action: "prepare", voiceId, transcript: "Test recording." };
  const reference = message(prepare);
  assert.deepEqual(await receive(reference), { id: reference.id, result: answer });
  assert.deepEqual(events.pop(), { body: prepare, timeout: 90000 });
  answer = { provider, action: "speak", audio: Buffer.alloc(1440000).toString("base64") };
  const utterance = message(speak);
  assert.deepEqual(await receive(utterance), { id: utterance.id, result: answer });
  assert.deepEqual(events.pop(), { body: speak, timeout: 90000 });
  assert.deepEqual(events, ["chat", "stop-chat"]);
  answer = new Error("VOICE_NOT_FOUND");
  assert.deepEqual(await receive(utterance), { id: utterance.id, result: { error: "VOICE_NOT_FOUND" } });
  for (answer of [new Error("internal service details"), { provider, action: "speak", audio: "AAA=", file: "bad" },
    { provider, action: "check", ready: true }, { provider, action: "speak", audio: "invalid" }]) {
    assert.deepEqual(await receive(utterance), unavailable(utterance.id));
  }
  assert.equal((await receive(query())).result.provider, "local-qwen");
  assert.deepEqual(events.slice(-2), ["stop-voice", "chat"]);
  stop();
  assert.equal(events.at(-1), "stop-chat");
  release();
  assert.equal(timers.pending, null);
  console.log("Voice bridge protocol, process switching and filtered error tests passed.");
}
test().catch((error) => { console.error(error); process.exitCode = 1; });
