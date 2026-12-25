// Pocket TTS by Kyutai (CC BY 4.0), via pocket-tts-js 0.1.0 (MIT).
import { PocketTTS } from "../vendor/pocket-tts-js/src/index.js?v=20261226audio";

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
        handle = await withTimeout(instance.cloneVoice(reference.samples, { inputSampleRate: reference.sampleRate }),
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

  // Ignore leading silence in a voice memo. Keep a little room before the
  // first syllable and never pass a silent or too short clip to the model.
  const lanes = Array.from({ length: decoded.numberOfChannels }, (_, i) => decoded.getChannelData(i));
  const block = Math.round(decoded.sampleRate * 0.02);
  let first = -1;
  let last = 0;
  let voiced = 0;
  for (let start = 0; start < decoded.length; start += block) {
    let power = 0;
    const end = Math.min(start + block, decoded.length);
    for (let i = start; i < end; i += 1) {
      const sample = lanes.length > 1 ? (lanes[0][i] + lanes[1][i]) / 2 : lanes[0][i];
      power += sample * sample;
    }
    if (power / (end - start) < 0.000004) continue;
    if (first < 0) first = start;
    last = end;
    voiced += end - start;
  }
  if (first < 0 || voiced < decoded.sampleRate) throw new Error("INVALID_AUDIO");
  if (last - first < 2.5 * decoded.sampleRate) throw new Error("AUDIO_TOO_SHORT");
  const start = Math.max(0, Math.min(first - block * 6, decoded.length - decoded.sampleRate * 3));
  const samples = new Float32Array(Math.min(decoded.length - start, decoded.sampleRate * MAX_REFERENCE_SECONDS));
  for (let channel = 0; channel < decoded.numberOfChannels; channel += 1) {
    const wave = decoded.getChannelData(channel);
    for (let index = 0; index < samples.length; index += 1) {
      samples[index] += wave[start + index] / decoded.numberOfChannels;
    }
  }
  if (!samples.some((sample) => Math.abs(sample) > 0.002)) throw new Error("INVALID_AUDIO");
  return { samples, sampleRate: decoded.sampleRate };
}

export async function createVoice(file, { onStatus } = {}) {
  const reference = await decodeReference(file);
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
  for (const source of playback.sources) source.stop();
  playback.resolve();
  playback.generating?.stop().catch(() => {});
}

export async function speakVoice(reference, text, { rate = 1, onStatus, context } = {}) {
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
      const voice = await loadReference(instance, reference, onStatus);
      if (playback.canceled) return;
      if (!context || context.state !== "running") throw new Error("PLAYBACK_BLOCKED");

      onStatus?.("speech.cloneGenerating");
      playback.generating = instance;
      try {
        await withTimeout(instance.generate(text, {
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
      playback.generated = true;
      if (!playback.sources.size) playback.resolve();
    });
    await finished;
  } finally {
    if (activePlayback === playback) stopVoice();
  }
}
