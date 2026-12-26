// Exercise sample handling and browser playback without downloading any weights.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { clearVoiceCache, createVoice, preparePrompt, speakVoice, stopVoice } from "../js/voice-engine.mjs";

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
audio[100] = 0.8; // a tap long before speech must not consume the 10 s budget
audio.fill(0.5, rate * 11);

function job(post) {
  const controller = new AbortController();
  return { signal: controller.signal, abort: () => controller.abort(),
    post: (body, signal) => post(JSON.parse(body), signal) };
}

const voiceId = "0a".repeat(32), replacementId = "1b".repeat(32);
const provider = "local-qwen-voice";
const preparedResponse = id => Response.json({ action: "prepare", provider, voiceId: id, transcript: "My sample." });
const spokenResponse = () => Response.json({ action: "speak", provider,
  audio: Buffer.from([0, 128, 0, 64, 0, 192]).toString("base64") });
const requests = [];
let transcript;
const desktop = job(body => {
  requests.push(body.action);
  if (body.action === "prepare") {
    const bytes = Buffer.from(body.audio, "base64");
    assert.equal(bytes.length, 10 * rate * 2);
    assert.equal(bytes.readInt16LE(rate * 2), 8192);
    return preparedResponse(voiceId);
  }
  assert.deepEqual(body, { action: "speak", voiceId, text: "Read it." });
  return spokenResponse();
});
desktop.onPrepared = data => { transcript = data.transcript; };
const remote = await createVoice(sample(audio), { onStatus, desktop });
assert.equal(remote.samples[rate], 0.25);
assert.equal(remote.qwenVoiceId, voiceId);
assert.equal(transcript, "My sample.");
assert.equal(remote.transcript, undefined);
let played;
const remoteContext = { ...context, createBuffer(channels, length, sampleRate) {
  assert.deepEqual([channels, length, sampleRate], [1, 3, rate]);
  return { duration: length / sampleRate, copyToChannel(samples) { played = [...samples]; } };
} };
await speakVoice(remote, "Read it.", { desktop, context: remoteContext });
assert.deepEqual(requests, ["prepare", "speak"]);
assert.deepEqual(played, [-1, 0.5, -0.5]);

const rebuild = job(body => {
  requests.push(body.action);
  if (body.action === "prepare") return preparedResponse(replacementId);
  if (body.voiceId === voiceId) return Response.json({ error: "VOICE_NOT_FOUND" }, { status: 404 });
  return spokenResponse();
});
await speakVoice(remote, "Recover.", { desktop: rebuild, context });
assert.deepEqual(requests.slice(-3), ["speak", "prepare", "speak"]);
assert.equal(remote.qwenVoiceId, replacementId);
let delayed;
const waiting = job((_body, signal) => new Promise(resolve => { delayed = { resolve, signal }; }));
played = null;
const interrupted = speakVoice(remote, "Do not play.", { desktop: waiting, context: remoteContext });
stopVoice();
assert.equal(delayed.signal.aborted, true);
delayed.resolve(spokenResponse());
await interrupted;
assert.equal(played, null);
for (const [status, expected] of [[403, /VOICE_AUTH/], [429, /VOICE_BUSY/], [503, /VOICE_UNAVAILABLE/]]) {
  const strict = job(() => Response.json({ error: "offline" }, { status }));
  strict.requireDesktop = true;
  await assert.rejects(speakVoice(remote, "Compare.", { desktop: strict, context }), expected);
  assert.equal(strict.fallback, undefined);
}
const unsupported = job(() => assert.fail("No uploading for unsupported preview text"));
unsupported.requireDesktop = true;
await assert.rejects(speakVoice(remote, "中文", { desktop: unsupported, context }), /VOICE_TEXT/);
assert.equal(calls.length, 0, "desktop playback and cancellation must not load Pocket TTS");

const reference = await createVoice(sample(audio), { onStatus });
await speakVoice(reference, "Read this.", { context });
await speakVoice({preset:"alba"}, "Hello.", { context });
await speakVoice(reference, "Another sentence.", { context });
stopVoice();
assert.deepEqual(calls, ["load", "extract", ["clone:1", "Read this."], "preset",
  ["builtin:alba", "Hello."], ["clone:1", "Another sentence."]]);
assert.ok(statuses.some(([key, data]) => key === "speech.cloneDownloadProgress" && data.percent > 0));
const quiet = new Float32Array(rate * 9);
for (let i = rate; i < rate * 6; i++) quiet[i] = 0.012 * Math.sin(2 * Math.PI * 183 * i / rate);
const prepared = preparePrompt(quiet, rate);
assert.ok(prepared.length >= rate * 5 && prepared.length < rate * 5.5);
assert.ok(prepared.some(v => v > 0.05), "raise a quiet recording");
assert.ok(prepared.subarray(-Math.floor(0.08 * rate)).every(v => v === 0));
assert.ok(quiet.every(v => v <= 0.0121), "do not modify the stored clip");
assert.throws(() => preparePrompt(new Float32Array(rate * 5).fill(1), rate), /AUDIO_CLIPPED/);
const sparse = new Float32Array(rate * 25);
sparse.fill(0.16, 0, rate * 1.5);
sparse.fill(0.16, rate * 22, rate * 23.5);
assert.throws(() => preparePrompt(sparse, rate), /AUDIO_TOO_SHORT/);
const saved = new Float32Array(rate * 10).fill(0.25);
await speakVoice({ samples: saved, sampleRate: rate }, "From an earlier version.", { context, rate: 0.8 });
assert.equal(saved.at(-1), 0.25);
assert.deepEqual(calls.slice(-2), ["extract", ["clone:1", "From an earlier version."]]);

let attempts = 0;
const offline = job(() => { attempts++; return Response.json({ error: "offline" }, { status: 503 }); });
const local = await createVoice(sample(audio), { desktop: offline });
await speakVoice(local, "Offline preview.", { context, desktop: offline });
assert.equal(attempts, 1, "do not retry the failed prepare during the same preview");
assert.equal(offline.fallback, "speech.qwenFallback");
assert.deepEqual(calls.at(-1), ["clone:1", "Offline preview."]);
const old = { samples: saved, sampleRate: rate };
const restore = job(body => body.action === "prepare" ? preparedResponse(voiceId) : spokenResponse());
await speakVoice(old, "Read my old recording.", { desktop: restore, context });
assert.equal(old.qwenVoiceId, voiceId);
assert.equal(saved.at(-1), 0.25);
const invalid = job(() => { attempts++; return spokenResponse(); });
await speakVoice(local, "Not English 中文", { context, desktop: invalid });
assert.equal(attempts, 1, "unsupported text never causes an upload");
assert.equal(invalid.fallback, "speech.qwenTextFallback");
assert.deepEqual(calls.at(-1), ["clone:1", "Not English 中文"]);
const broken = job(() => Response.json({ action: "speak", provider, audio: "AA==" }));
await speakVoice(remote, "Missing samples.", { context, desktop: broken });
assert.equal(broken.fallback, "speech.qwenFallback");
assert.deepEqual(calls.at(-1), ["clone:1", "Missing samples."]);
console.log("Voice sample validation, reference reuse and synthesis routing passed.");

// Simulate a decoder slower than real time. An audio source started for each
// packet would leave seconds of silence before the next packet arrived.
const starts = [];
const slowContext = {
  ...context,
  createBuffer(_, length, sampleRate) {
    return { duration: length / sampleRate, copyToChannel(data) { this.samples = data.slice(); } };
  },
  createBufferSource() {
    return { connect() {}, disconnect() {}, stop() {}, start(when) {
      starts.push({ when, samples: this.buffer.samples });
      queueMicrotask(() => this.onended());
    } };
  }
};
const phrase = "I like to walk through the park with my friends on sunny days. ".repeat(3).trim();
const passage = phrase + " " + phrase;
const packets = [
  new Float32Array(rate * 0.24).fill(.25),
  new Float32Array(rate * 6).fill(.5),
  new Float32Array(rate * 0.25),
  new Float32Array(rate).fill(.125)
];
const whole = new Float32Array(packets.reduce((n, p) => n + p.length, 0));
let offset = 0;
for (const packet of packets) { whole.set(packet, offset); offset += packet.length; }
const generations = [];
PocketTTS.prototype.generate = async (text, { onChunk }) => {
  generations.push(text);
  const prior = starts.length;
  if (text !== phrase && text !== passage) return onChunk(Float32Array.of(.4, .6));
  onChunk(packets[0]);
  slowContext.currentTime += 3;
  await Promise.resolve();
  onChunk(packets[1]);
  assert.equal(starts.length, prior, "do not cut a word on a packet boundary");
  onChunk(packets[2], { isSilence: true });
  assert.equal(starts.length, prior + Number(text === passage), "only a long passage can flush at a real pause");
  slowContext.currentTime += 1;
  onChunk(packets[3]);
};
reference.matchOriginal = false;
await speakVoice(reference, phrase, { context: slowContext });
assert.equal(starts.length, 1);
assert.deepEqual(starts[0].samples, whole);
assert.ok(starts[0].when >= slowContext.currentTime);
await speakVoice(reference, phrase, { context: slowContext, rate: 0.8 });
assert.equal(starts[1].samples.length, Math.round(whole.length / 0.8));
reference.matchOriginal = true;
await speakVoice(reference, phrase, { context: slowContext });
assert.deepEqual(generations, [phrase], "repeat, match toggling and tempo changes reuse the raw audio");
await speakVoice(reference, passage, { context: slowContext });
assert.equal(starts.length, 5);
assert.equal(starts[3].samples.length, whole.length - packets[3].length);
assert.equal(starts[4].when, starts[3].when + starts[3].samples.length / rate);
assert.deepEqual(starts[4].samples, packets[3]);

// A recording, a second recording with the same name, and the desktop model
// must never reuse one another's results.
await speakVoice(local, phrase, { context: slowContext });
assert.equal(generations.length, 3);
reference.qwenVoiceId = voiceId;
let posts = 0;
const server = () => job(() => { posts++; return spokenResponse(); });
await speakVoice(reference, phrase, { context: slowContext, desktop: server() });
await speakVoice(reference, phrase, { context: slowContext, desktop: server() });
assert.equal(posts, 1);
assert.deepEqual([...starts.at(-1).samples], [-1, 0.5, -0.5]);
reference.qwenVoiceId = replacementId;
await speakVoice(reference, phrase, { context: slowContext, desktop: server() });
assert.equal(posts, 2);
await speakVoice(reference, phrase, { context: slowContext });
assert.equal(generations.length, 3);
assert.deepEqual(starts.at(-1).samples, whole);
for (let n = 0; n < 8; n++) await speakVoice(reference, "Fill " + n, { context: slowContext });
await speakVoice(reference, phrase, { context: slowContext });
assert.equal(generations.at(-1), phrase, "oldest entry must be evicted");
const countBeforeClear = generations.length;
clearVoiceCache();
await speakVoice(reference, phrase, { context: slowContext });
assert.equal(generations.length, countBeforeClear + 1);

// Stop a partial result before the worker acknowledges cancellation. Neither
// the first packet nor late packets may be played or saved for replay.
let resume;
const previousStarts = starts.length;
const generate = PocketTTS.prototype.generate;
PocketTTS.prototype.generate = async (_text, { onChunk }) => {
  onChunk(packets[0]);
  await new Promise(resolve => { resume = resolve; });
  onChunk(packets[1]);
};
const partial = speakVoice(reference, "Cancel me.", { context: slowContext });
await new Promise(resolve => setImmediate(resolve));
stopVoice();
resume();
await partial;
assert.equal(starts.length, previousStarts);
PocketTTS.prototype.generate = generate;
await speakVoice(reference, "Cancel me.", { context: slowContext });
assert.equal(generations.at(-1), "Cancel me.");
assert.equal(starts.at(-1).samples.length, 2);
console.log("Continuous playback, pause grouping, short audio caching and cancellation passed.");
