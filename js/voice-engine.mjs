// Pocket TTS by Kyutai (CC BY 4.0), via pocket-tts-js 0.1.0 (MIT).
import { PocketTTS } from "../vendor/pocket-tts-js/src/index.js?v=20261227timbre";
import { changeTempo } from "./speech-tempo.mjs?v=20261227timbre";
import { QWEN_RATE, tryDesktopVoice } from "./qwen-voice.mjs?v=20261227desktop";

const MODEL_URL = "https://huggingface.co/vlapky/pocket-tts-onnx/resolve/c469236dbc5f68287fa2fbf175b66de3b80123af/onnx";
const REFERENCE_RATE = 24000;
const MAX_REFERENCE_SECONDS = 10;
const MAX_FILE_BYTES = 20 * 1024 * 1024;

let model;
let voiceHandles = new WeakMap();
let pendingWork = Promise.resolve();
let activePlayback;
let voiceProgress;

// Byte sizes from the pinned English bundle. Only count the individual files
// which actually report progress. Preset voices are fetched on first use.
const assetSizes = {
  tokenizer: 59339, mimi_encoder: 20779616, text_conditioner: 16388384,
  flow_lm_main: 76341079, flow_lm_flow: 9962530, mimi_decoder: 22684077
};

function progressTracker(onStatus) {
  const completed = {};
  let last;
  const total = Object.values(assetSizes).reduce((sum, bytes) => sum + bytes, 0);
  return ({ label, loaded }) => {
    if (label === "voices") return voiceProgress?.(loaded);
    if (!Object.hasOwn(assetSizes, label)) return;
    completed[label] = Math.min(loaded, assetSizes[label]);
    const percent = Math.floor(100 * Object.values(completed).reduce((sum, size) => sum + size, 0) / total);
    if (percent !== last) onStatus?.("speech.cloneDownloadProgress", { percent });
    last = percent;
  };
}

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
    await withTimeout(instance.load(progressTracker(onStatus)), 300000, "VOICE_DOWNLOAD_FAILED");
    model = instance;
    voiceHandles = new WeakMap();
    return model;
  } catch (error) {
    instance.destroy();
    if (/fetch|load failed|network|import|download|timed? ?out/i.test(error.message)) throw new Error("VOICE_DOWNLOAD_FAILED");
    throw error;
  }
}

// Upgrade older browser recordings in memory without overwriting them.
function referenceSamples(reference) {
  return reference.prepared ? reference.samples : preparePrompt(reference.samples, reference.sampleRate);
}

async function loadReference(instance, reference, onStatus) {
  let handle = voiceHandles.get(reference);
  if (!handle) {
    try {
      if (reference.preset) {
        if (!instance.predefinedVoices.includes(reference.preset)) throw new Error("INVALID_VOICE");
        let last;
        voiceProgress = (loaded) => {
          const percent = Math.min(100, Math.floor(100 * loaded / 52401928));
          if (percent !== last) onStatus?.("speech.loadingPresets", { percent });
          last = percent;
        };
        voiceProgress(0);
        handle = await withTimeout(instance.loadVoice(reference.preset), 180000, "VOICE_DOWNLOAD_FAILED");
      } else {
        onStatus?.("speech.clonePreparing");
        const samples = referenceSamples(reference);
        handle = await withTimeout(instance.cloneVoice(samples, { inputSampleRate: reference.sampleRate }),
          90000, "CLONE_UNAVAILABLE");
      }
      voiceHandles.set(reference, handle);
    } catch (error) {
      instance.destroy();
      model = null;
      voiceHandles = new WeakMap();
      if (/fetch|voices unavailable|network/i.test(error.message)) throw new Error("VOICE_DOWNLOAD_FAILED");
      throw error;
    } finally {
      voiceProgress = undefined;
    }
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

  const mono = new Float32Array(decoded.length);
  for (let channel = 0; channel < decoded.numberOfChannels; channel += 1) {
    const wave = decoded.getChannelData(channel);
    for (let i = 0; i < mono.length; i++) mono[i] += wave[i] / decoded.numberOfChannels;
  }
  return { samples: preparePrompt(mono, decoded.sampleRate), sampleRate: decoded.sampleRate, prepared: true };
}

// Find one continuous excerpt instead of combining different parts of a memo.
// A tap on the microphone before a long pause must not set the start time.
export function preparePrompt(mono, rate) {
  const block = Math.round(rate * 0.02);
  const energy = new Float32Array(Math.ceil(mono.length / block));
  let loudest = 0;
  for (let n = 0; n < energy.length; n++) {
    const from = n * block, to = Math.min(from + block, mono.length);
    let power = 0;
    for (let i = from; i < to; i++) power += mono[i] * mono[i];
    energy[n] = Math.sqrt(power / (to - from));
    loudest = Math.max(loudest, energy[n]);
  }
  if (!(loudest > 0.002)) throw new Error("INVALID_AUDIO");
  const sorted = energy.slice().sort();
  const floor = sorted[Math.floor(sorted.length * 0.1)];
  const threshold = Math.max(0.0008, Math.min(floor * 2.5, loudest * 0.12), loudest * 10 ** (-35 / 20));
  // Leave 80 ms of silence at the end of the prompt, as in Pocket TTS.
  const pause = Math.round(rate * 0.08);
  const limit = Math.floor((rate * MAX_REFERENCE_SECONDS - pause) / block);
  let count = 0, bestCount = 0, end = 0;
  for (let n = 0; n < energy.length; n++) {
    if (energy[n] >= threshold) count++;
    if (n >= limit && energy[n - limit] >= threshold) count--;
    if (count > bestCount) {
      end = n + 1;
      bestCount = count;
    }
  }
  const earliest = Math.max(0, end - limit);
  let first = earliest;
  while (first < end && energy[first] < threshold) first++;
  if (bestCount * block < 1.8 * rate || (end - first) * block < 2.5 * rate) throw new Error("AUDIO_TOO_SHORT");
  const start = Math.max(earliest, first - 6) * block;
  const signal = mono.subarray(start, end * block);
  let peak = 0, power = 0, clipped = 0;
  for (let i = 0; i < signal.length; i++) {
    const v = Math.abs(signal[i]);
    peak = Math.max(peak, v);
    power += v * v;
    if (v >= 0.999) clipped++;
  }
  if (clipped > signal.length * 0.02) throw new Error("AUDIO_CLIPPED");
  // A single bounded gain preserves the speaker's own dynamics.
  const rms = Math.sqrt(power / (bestCount * block));
  const gain = Math.min(8, 0.95 / peak, Math.max(1, 0.075 / rms));
  const samples = new Float32Array(signal.length + pause);
  for (let i = 0; i < signal.length; i++) {
    const fade = Math.min(1, (signal.length - 1 - i) / block);
    samples[i] = signal[i] * gain * fade;
  }
  return samples;
}

export async function createVoice(file, { onStatus, desktop } = {}) {
  const reference = await decodeReference(file);
  if (desktop && await tryDesktopVoice(reference, () => reference.samples, undefined, desktop, onStatus)) {
    return reference;
  }
  return enqueue(async () => {
    const instance = await getModel(onStatus);
    await loadReference(instance, reference, onStatus);
    return reference;
  });
}

export function stopVoice() {
  const playback = activePlayback;
  if (!playback) return;
  activePlayback = undefined;
  playback.canceled = true;
  playback.desktop?.abort();
  for (const source of playback.sources) source.stop();
  playback.resolve();
  playback.generating?.stop().catch(() => {});
}

export async function speakVoice(reference, text, { rate = 1, onStatus, context, desktop } = {}) {
  stopVoice();
  const playback = { sources: new Set(), canceled: false, nextTime: 0, desktop };
  const finished = new Promise((resolve) => { playback.resolve = resolve; });
  activePlayback = playback;
  const playbackRate = Number.isFinite(rate) ? Math.max(0.5, Math.min(rate, 1.3)) : 1;

  function playChunk(samples, sampleRate) {
    if (playback.canceled || !samples.length) return;
    if (!context || context.state !== "running") throw new Error("PLAYBACK_BLOCKED");
    const speech = changeTempo(samples, sampleRate, playbackRate);
    const buffer = context.createBuffer(1, speech.length, sampleRate);
    buffer.copyToChannel(speech, 0);
    const source = context.createBufferSource();
    source.buffer = buffer;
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
    playback.nextTime = start + buffer.duration;
  }

  try {
    const audio = desktop && await tryDesktopVoice(reference, () => referenceSamples(reference), text, desktop, onStatus);
    if (playback.canceled) return;
    if (audio) {
      playChunk(audio, QWEN_RATE);
    } else await enqueue(async () => {
      if (playback.canceled) return;
      const instance = await getModel(onStatus);
      if (playback.canceled) return;
      const voice = await loadReference(instance, reference, onStatus);
      if (playback.canceled) return;
      if (!context || context.state !== "running") throw new Error("PLAYBACK_BLOCKED");

      onStatus?.("speech.cloneGenerating");
      playback.generating = instance;
      try {
        await withTimeout(instance.generate(text, {
          voice,
          onChunk: samples => playChunk(samples, instance.sampleRate)
        }), 180000, "CLONE_UNAVAILABLE");
      } catch (error) {
        model = null;
        voiceHandles = new WeakMap();
        instance.destroy();
        throw error;
      } finally {
        playback.generating = undefined;
      }
      if (!playback.canceled && !playback.nextTime) throw new Error("CLONE_UNAVAILABLE");
    });
    playback.generated = true;
    if (!playback.sources.size) playback.resolve();
    await finished;
  } catch (error) {
    if (!playback.canceled) throw error;
  } finally {
    if (activePlayback === playback) stopVoice();
  }
}
