const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");

const read = name => readFileSync(join(__dirname, "..", "js", name), "utf8");
const flush = () => new Promise(resolve => setImmediate(resolve));

// Pass synthetic audio through both sides of the worklet message port.
function device() {
  const track = { stopped: false, stop() { this.stopped = true; } };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  const state = { track, stream, timers: new Map(), started: 0 };
  const rate = 24000;
  const window = {
    navigator: { mediaDevices: { getUserMedia: async () => stream } },
    AudioContext: class {
      sampleRate = rate;
      audioWorklet = { addModule(url) { assert.match(url, /learning\/js\/voice-capture-worklet\.js/); } };
      resume() {}
      createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
      async close() { state.closed = true; }
    },
    AudioWorkletNode: class {
      constructor() {
        this.port = { close() {} };
        const port = this.port;
        vm.runInNewContext(read("voice-capture-worklet.js"), {
          AudioWorkletProcessor: class { port = { postMessage: data => port.onmessage({ data: data.slice() }) }; },
          registerProcessor(name, Processor) { state.processor = new Processor(); }
        });
      }
      connect() {}
      disconnect() {}
    }
  };
  vm.runInNewContext(read("voice-recorder.js"), {
    window, File, URL, queueMicrotask,
    document: { currentScript: { src: "https://example.org/learning/js/voice-recorder.js" } },
    setTimeout(fn, ms) { state.timers.set(fn, ms); return fn; },
    clearTimeout(fn) { state.timers.delete(fn); }
  });
  return Object.assign(state, {
    window,
    begin() {
      return window.VoiceRecorder.start({
        onStart() { state.started++; },
        onTick(seconds) { state.seconds = seconds; },
        onFinish(file) { state.file = file; },
        onError(key) { state.error = key; }
      });
    },
    feed(seconds, value = 0.5) {
      const block = new Float32Array(128).fill(value);
      for (let i = 0; i < seconds * rate; i += block.length) state.processor.process([[block]]);
    },
    checkStopped() {
      assert.equal(track.stopped, true);
      assert.equal(state.closed, true);
      assert.equal(state.timers.size, 0);
    }
  });
}

test("worklet captures mono WAV and stops automatically at ten seconds", async () => {
  const d = device();
  d.begin();
  await flush();
  d.feed(11);
  d.checkStopped();
  assert.equal(d.started, 1);
  assert.equal(d.seconds, 10);
  assert.equal(d.file.type, "audio/wav");
  const bytes = Buffer.from(await d.file.arrayBuffer());
  assert.equal(bytes.toString("ascii", 8, 12), "WAVE");
  assert.equal(bytes.readUInt16LE(22), 1);
  assert.equal(bytes.readUInt32LE(24), 24000);
  assert.equal(bytes.readUInt32LE(40), 10 * 24000 * 2);
  assert.equal(bytes.readInt16LE(44), 16384);
});

test("recording requests unprocessed mono speech without mandatory device constraints", async () => {
  const d = device();
  const requests = [];
  d.window.navigator.mediaDevices.getUserMedia = async options => {
    requests.push(structuredClone(options));
    return d.stream;
  };
  const session = d.begin();
  await flush();
  assert.deepEqual(requests, [{ audio: {
    channelCount: { ideal: 1 },
    autoGainControl: { ideal: false },
    echoCancellation: { ideal: false },
    noiseSuppression: { ideal: false }
  } }]);
  session.cancel();
  d.checkStopped();
});

test("only unsupported constraints retry once with plain audio", async () => {
  for (const name of ["TypeError", "OverconstrainedError", "ConstraintNotSatisfiedError"]) {
    const d = device();
    const requests = [];
    d.window.navigator.mediaDevices.getUserMedia = options => {
      requests.push(options);
      if (requests.length === 1) {
        if (name === "TypeError") throw new TypeError("Legacy constraints");
        return Promise.reject(new DOMException("", name));
      }
      return Promise.resolve(d.stream);
    };
    const session = d.begin();
    await flush();
    assert.equal(requests.length, 2);
    assert.equal(requests[1].audio, true);
    d.feed(4);
    session.stop();
    assert.equal(d.file.type, "audio/wav");
    d.checkStopped();
  }
});

test("cancelling before a constraint error never prompts again", async () => {
  const d = device();
  let calls = 0;
  d.window.navigator.mediaDevices.getUserMedia = async () => {
    calls++;
    throw new DOMException("", "OverconstrainedError");
  };
  d.begin().cancel();
  await flush();
  assert.equal(calls, 1);
  assert.equal(d.closed, true);
  assert.equal(d.error, undefined);
});

test("manual stop rejects short or silent takes, accepts speech and handles disconnects", async () => {
  for (const [seconds, amplitude, error] of [[2, 0.5, "speech.recordTooShort"], [5, 0, "speech.micFailed"],
    [5, 0.2, undefined], [0, 0, "speech.micFailed"]]) {
    const d = device();
    const session = d.begin();
    await flush();
    if (seconds) d.feed(seconds, amplitude);
    else d.track.onended();
    session.stop();
    await flush();
    d.checkStopped();
    assert.equal(d.error, error);
    assert.equal(Boolean(d.file), !error);
  }
});

test("late permission is released and blocked or unsupported mics report an actionable error", async () => {
  const late = device();
  late.begin().cancel();
  await flush();
  late.checkStopped();
  assert.equal(late.started, 0);
  assert.equal(late.error, undefined);
  for (const name of ["NotAllowedError", "SecurityError", "NotReadableError"]) {
    const blocked = device();
    let calls = 0;
    blocked.window.navigator.mediaDevices.getUserMedia = async () => {
      calls++;
      throw new DOMException("", name);
    };
    blocked.begin();
    await flush();
    assert.equal(calls, 1);
    assert.equal(blocked.error, name === "NotReadableError" ? "speech.micFailed" : "speech.micDenied");
    assert.equal(blocked.closed, true);
  }
  const unsupported = device();
  delete unsupported.window.navigator.mediaDevices;
  unsupported.begin();
  assert.equal(unsupported.error, undefined);
  await flush();
  assert.equal(unsupported.error, "speech.micUnavailable");
});
