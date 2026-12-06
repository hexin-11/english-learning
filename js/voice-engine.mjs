// Pocket TTS by Kyutai (CC BY 4.0), via pocket-tts-js 0.1.0 (MIT).
import { PocketTTS } from "../vendor/pocket-tts-js/src/index.js";

const MODEL_URL = "https://huggingface.co/vlapky/pocket-tts-onnx/resolve/c469236dbc5f68287fa2fbf175b66de3b80123af/onnx";
const REFERENCE_RATE = 24000;
const MAX_REFERENCE_SECONDS = 10;
const MAX_FILE_BYTES = 20 * 1024 * 1024;

let context;
let model;
let voiceHandles = new WeakMap();
let pendingWork = Promise.resolve();
let activePlayback;

function enqueue(work) {
  const result = pendingWork.then(work);
  pendingWork = result.catch(() => {});
  return result;
}

function withTimeout(promise, milliseconds, code) {
  let timer;
  const timeout = new Promise((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(code)), milliseconds);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function getModel(onStatus) {
  if (model) return model;

  onStatus?.("speech.cloneDownload");
  const instance = new PocketTTS({
    language: "english_2026-04",
    quantized: true,
    voiceCloning: true,
    modelBaseUrl: MODEL_URL,
    cacheName: "xiaohe-pocket-tts-c469236",
    maxThreads: 2
  });
  try {
    await withTimeout(instance.load(), 300000, "CLONE_UNAVAILABLE");
    model = instance;
    voiceHandles = new WeakMap();
    return model;
  } catch (error) {
    instance.destroy();
    throw error;
  }
}

async function cloneReference(instance, reference) {
  let handle = voiceHandles.get(reference);
  if (!handle) {
    handle = await instance.cloneVoice(reference.samples, { inputSampleRate: reference.sampleRate });
    voiceHandles.set(reference, handle);
  }
  return handle;
}

async function decodeReference(file) {
  if (!file?.size) throw new Error("INVALID_AUDIO");
  if (file.size > MAX_FILE_BYTES) throw new Error("AUDIO_TOO_LARGE");
  const OfflineContext = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
  if (!OfflineContext) throw new Error("CLONE_UNAVAILABLE");

  let decoded;
  try {
    const decoder = new OfflineContext(1, 1, REFERENCE_RATE);
    decoded = await decoder.decodeAudioData(await file.arrayBuffer());
  } catch (_error) {
    throw new Error("INVALID_AUDIO");
  }
  if (decoded.duration < 3) throw new Error("AUDIO_TOO_SHORT");

  const samples = new Float32Array(Math.min(decoded.length, decoded.sampleRate * MAX_REFERENCE_SECONDS));
  for (let channel = 0; channel < decoded.numberOfChannels; channel += 1) {
    const wave = decoded.getChannelData(channel);
    for (let index = 0; index < samples.length; index += 1) {
      samples[index] += wave[index] / decoded.numberOfChannels;
    }
  }
  if (!samples.some((sample) => Math.abs(sample) > 0.002)) throw new Error("INVALID_AUDIO");
  return { samples, sampleRate: decoded.sampleRate };
}

export async function createVoice(file, { onStatus } = {}) {
  const reference = await decodeReference(file);
  return enqueue(async () => {
    const instance = await getModel(onStatus);
    onStatus?.("speech.clonePreparing");
    await cloneReference(instance, reference);
    return reference;
  });
}

export async function unlockPlayback() {
  const AudioContext = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!AudioContext) throw new Error("CLONE_UNAVAILABLE");
  context ??= new AudioContext();
  if (context.state !== "running") {
    try {
      await withTimeout(context.resume(), 2000, "PLAYBACK_BLOCKED");
    } catch (_error) {
      throw new Error("PLAYBACK_BLOCKED");
    }
  }
}

export function stopVoice() {
  const playback = activePlayback;
  if (!playback) return;
  activePlayback = undefined;
  playback.canceled = true;
  for (const source of playback.sources) source.stop();
  playback.resolve();
  playback.generating?.stop().catch(() => {});
}

export async function speakVoice(reference, text, { rate = 1, onStatus } = {}) {
  stopVoice();
  const playback = { sources: new Set(), canceled: false, nextTime: 0 };
  const finished = new Promise((resolve) => { playback.resolve = resolve; });
  activePlayback = playback;
  const playbackRate = Number.isFinite(rate) ? Math.max(0.5, Math.min(rate, 1.3)) : 1;

  try {
    await enqueue(async () => {
      if (playback.canceled) return;
      const instance = await getModel(onStatus);
      if (playback.canceled) return;
      const voice = await cloneReference(instance, reference);
      if (playback.canceled) return;

      onStatus?.("speech.cloneGenerating");
      playback.generating = instance;
      try {
        await instance.generate(text, {
          voice,
          onChunk(samples) {
            if (playback.canceled || !samples.length) return;
            const buffer = context.createBuffer(1, samples.length, instance.sampleRate);
            buffer.copyToChannel(samples, 0);
            const source = context.createBufferSource();
            source.buffer = buffer;
            source.playbackRate.value = playbackRate;
            source.connect(context.destination);
            source.onended = () => {
              source.disconnect();
              playback.sources.delete(source);
              if (playback.generated && !playback.sources.size) playback.resolve();
            };
            const start = Math.max(context.currentTime + 0.025, playback.nextTime);
            source.start(start);
            playback.sources.add(source);
            if (!playback.nextTime) onStatus?.("speech.clonePlaying");
            playback.nextTime = start + buffer.duration / playbackRate;
          }
        });
      } finally {
        playback.generating = undefined;
      }
      if (!playback.canceled && !playback.nextTime) throw new Error("CLONE_UNAVAILABLE");
      playback.generated = true;
      if (!playback.sources.size) playback.resolve();
    });
    await finished;
  } finally {
    if (activePlayback === playback) stopVoice();
  }
}
