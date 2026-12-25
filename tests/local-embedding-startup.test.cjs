"use strict";

const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { after, mock, test } = require("node:test");

after(() => mock.restoreAll());

// Drive the real service protocol without starting Python or waiting for a cold model.
const children = [];
mock.method(require("node:child_process"), "spawn", (python, args, options) => {
  const child = new EventEmitter();
  child.command = { python, args, options };
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.requests = [];
  child.stdin.on("data", (line) => child.requests.push(JSON.parse(line)));
  child.kill = () => { child.killed = true; };
  child.reply = (index, value) => child.stdout.write(JSON.stringify({
    id: child.requests[index].id, data: [[value]]
  }) + "\n");
  children.push(child);
  return child;
});
const { pythonService } = require("../server/local-tutor");

let now = 0;
const timers = new Set();
mock.method(globalThis, "setTimeout", (callback, delay) => {
  const timer = { callback, at: now + delay, unref() { return this; } };
  timers.add(timer);
  return timer;
});
mock.method(globalThis, "clearTimeout", (timer) => timers.delete(timer));
function advance(ms) {
  now += ms;
  for (const timer of timers) {
    if (timer.at <= now && timers.delete(timer)) timer.callback();
  }
}

test("Local embedding cold start, timeout and recovery", async () => {
  const service = pythonService(["server/embedding.py"], { startupTimeout: 120000 });
  const batch = (text) => service.run({ texts: [text] }, 18000);
  let expired = false;
  const first = assert.rejects(batch("flight delay"), /LOCAL_MODEL_UNAVAILABLE/).then(() => { expired = true; });
  const cold = children[0];
  advance(17999);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(expired, false);
  advance(1);
  await first;
  assert.ok(!cold.killed, "a slow first batch must not discard model startup");
  advance(58000); // Browser timeout at 16 seconds, then a 60 second cooldown.
  const next = batch("delicious");
  assert.equal(children.length, 1);
  cold.reply(0, 111);
  cold.reply(1, 222);
  assert.deepEqual((await next).data, [[222]], "the previous batch cannot answer a later query");
  advance(44000);
  assert.ok(!cold.killed, "late success must clear the startup deadline");
  const stalled = assert.rejects(batch("warm"), /LOCAL_MODEL_UNAVAILABLE/);
  advance(18000);
  await stalled;
  assert.ok(cold.killed, "a warm model still has the normal deadline");

  const timeouts = Array.from({ length: 4 }, () => assert.rejects(batch("cold"), /LOCAL_MODEL_UNAVAILABLE/));
  advance(18000);
  await Promise.all(timeouts);
  await assert.rejects(batch("overflow"), /LOCAL_MODEL_BUSY/, "expired work still counts toward the queue limit");
  advance(102000);
  assert.ok(children[1].killed, "a permanently stuck process must be stopped");
  const retry = batch("retry");
  children[2].reply(0, 333);
  assert.deepEqual((await retry).data, [[333]]);
  advance(180000);
  assert.ok(children[2].killed, "idle models must release memory");

  const tutor = pythonService(["training/xiaohe_dual.py", "serve"]);
  const answer = assert.rejects(tutor.run({ messages: [] }, 45000), /LOCAL_MODEL_UNAVAILABLE/);
  advance(45000);
  await answer;
  assert.ok(children[3].killed, "the tutor deadline is unchanged");
  const closing = assert.rejects(batch("shutdown"), /LOCAL_MODEL_UNAVAILABLE/);
  service.stop();
  await closing;
  assert.ok(children[4].killed);
  assert.equal(timers.size, 0);
  console.log("Local embedding cold start, timeout and recovery tests passed.");
});

test("Local voice uses its own Python process and releases it after five idle minutes", async () => {
  const service = pythonService(["server/qwen_voice.py"], { pythonPath: "voice-python", idleTimeout: 300000 });
  const probe = service.run({ action: "check" }, 90000);
  const voice = children.at(-1);
  assert.equal(voice.command.python, "voice-python");
  assert.deepEqual(voice.command.args, ["-B", "server/qwen_voice.py"]);
  assert.equal(voice.command.options.env.HF_HUB_OFFLINE, "1");
  assert.equal(voice.command.options.stdio[2], "ignore");
  assert.deepEqual(voice.requests, [{ id: "1", action: "check" }]);
  voice.reply(0, 123);
  await probe;
  advance(299999);
  assert.ok(!voice.killed);
  const missing = assert.rejects(service.run({ action: "speak" }, 90000), /VOICE_NOT_FOUND/);
  voice.stdout.write(JSON.stringify({ id: "2", error: "VOICE_NOT_FOUND" }) + "\n");
  await missing;
  advance(299999);
  assert.ok(!voice.killed);
  advance(1);
  assert.ok(voice.killed);
  const stalled = assert.rejects(service.run({ action: "check" }, 90000), /LOCAL_MODEL_UNAVAILABLE/);
  const replacement = children.at(-1);
  assert.notEqual(replacement, voice);
  advance(89999);
  assert.ok(!replacement.killed);
  advance(1);
  await stalled;
  assert.ok(replacement.killed);
  assert.equal(timers.size, 0);
});
