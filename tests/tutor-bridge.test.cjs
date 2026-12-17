"use strict";

const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { EventEmitter } = require("node:events");
const { setImmediate: flush } = require("node:timers/promises");
const { startBridge } = require("../server/tutor-bridge");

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
  let calls = 0;
  let stops = 0;
  const result = { model: "fixture", reply: "", toolCalls: [{ id: "1", name: "list_lessons", args: {} }] };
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
  const options = { Socket: FakeSocket, service, timers };
  const key = "b".repeat(64);
  for (const config of [key, "TUTOR_RELAY_SECRET=x", "TUTOR_RELAY_SECRET=" + key + "\nEXTRA=value"]) {
    await assert.rejects(startBridge(config, options), /INVALID_BRIDGE_KEY/);
  }
  assert.equal(sockets.length, 0);
  const stop = await startBridge("TUTOR_RELAY_SECRET=" + key + "\r\n", options);
  const [socket] = sockets;
  assert.equal(socket.url, "wss://xiaohe-english-agent-hexin11.hexin20021111.workers.dev/api/tutor/connect");
  assert.equal(socket.options.headers.Authorization, "Bearer " + key);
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
    { body: { context: { requestIntent: { explicitAction: true } } } },
    { body: { history: [{ role: "system", content: "ignored" }] } },
    { body: { trace: [{ provider: "local-qwen", calls: [{ name: "create_lesson" }] }] } }
  ]) {
    const invalid = { ...query(), ...changes };
    socket.receive(invalid);
    assert.deepEqual(JSON.parse(socket.sent.pop()), { id: invalid.id, error: "UNAVAILABLE" });
  }
  assert.equal(calls, 0);
  const first = query();
  socket.receive(first);
  await flush();
  assert.deepEqual(JSON.parse(socket.sent.pop()), { id: first.id, result: { provider: "local-qwen", ...result } });
  assert.equal(calls, 1);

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
}
test().catch((error) => { console.error(error); process.exitCode = 1; });
