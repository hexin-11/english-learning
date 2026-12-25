// Exercise sample handling and browser playback without downloading any weights.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createVoice, speakVoice, stopVoice } from "../js/voice-engine.mjs";

const engine = new URL("../js/voice-engine.mjs", import.meta.url);
const path = readFileSync(engine, "utf8").match(/from "([^"]+\/pocket-tts-js\/src\/index.js[^"]*)"/)[1];
const { PocketTTS } = await import(new URL(path, engine));
const rate = 24000;
const calls = [];
const statuses = [];
const onStatus = (key, args) => statuses.push([key, args]);

globalThis.OfflineAudioContext = class {
  async decodeAudioData(samples) {
    if (!samples) throw new Error("bad audio");
    return { numberOfChannels: 2, sampleRate: rate, duration: samples.length / rate, length: samples.length,
      getChannelData: channel => channel ? samples : new Float32Array(samples.length) };
  }
};
const sample = samples => ({ size: 100, arrayBuffer: async () => samples });
const context = {
  state: "running", currentTime: 0,
  createBuffer: (_, length, sampleRate) => ({ duration: length / sampleRate, copyToChannel() {} }),
  createBufferSource: () => ({ connect() {}, disconnect() {}, playbackRate: {},
    start() { queueMicrotask(() => this.onended()); } })
};
Object.assign(PocketTTS.prototype, {
  async load(progress) {
    calls.push("load");
    this.bundle = { sampleRate: rate, predefinedVoices: ["alba"] };
    progress({ type: "progress", label: "flow_lm_main", loaded: 76341079 });
  },
  async cloneVoice(samples) {
    calls.push("extract");
    assert.equal(samples.length, rate * 10);
    assert.equal(samples[rate], 0.25);
    return "clone:1";
  },
  async loadVoice(name) { calls.push("preset"); return "builtin:" + name; },
  async generate(text, { voice, onChunk }) {
    calls.push([voice, text]);
    onChunk(Float32Array.of(.1, .2, .1));
  }
});

await assert.rejects(createVoice({size: 21 * 1024 * 1024}), /AUDIO_TOO_LARGE/);
await assert.rejects(createVoice(sample(null)), /INVALID_AUDIO/);
await assert.rejects(createVoice(sample(new Float32Array(rate * 2))), /AUDIO_TOO_SHORT/);
await assert.rejects(createVoice(sample(new Float32Array(rate * 4))), /INVALID_AUDIO/);
assert.equal(calls.length, 0);

const audio = new Float32Array(rate * 24);
audio.fill(0.5, rate * 11);
const reference = await createVoice(sample(audio), { onStatus });
await speakVoice(reference, "Read this.", { context });
await speakVoice({preset:"alba"}, "Hello.", { context });
await speakVoice(reference, "Another sentence.", { context });
stopVoice();
assert.deepEqual(calls, ["load", "extract", ["clone:1", "Read this."], "preset",
  ["builtin:alba", "Hello."], ["clone:1", "Another sentence."]]);
assert.ok(statuses.some(([key, data]) => key === "speech.cloneDownloadProgress" && data.percent > 0));
console.log("Voice sample validation, reference reuse and synthesis routing passed.");
