// The private desktop service accepts mono, little-endian PCM16 at 24 kHz.
// Keep the original Float32Array for local playback and Pocket TTS.
export const QWEN_RATE = 24000;
const validId = id => typeof id === "string" && /^[0-9a-f]{64}$/.test(id);
const englishText = text => text.length <= 280 && /[A-Za-z]/.test(text)
  && /^[\p{Script=Latin}0-9 .,;:!?'"’‘“”()…%&$£€+#@=\/–—-]+$/u.test(text);

function encodeReference(samples, sampleRate) {
  if (sampleRate !== QWEN_RATE || !samples?.length || samples.length > QWEN_RATE * 10) {
    throw new Error("INVALID_AUDIO");
  }
  // The silence trim may shorten a valid three-second recording slightly.
  const bytes = new Uint8Array(Math.max(QWEN_RATE * 3, samples.length) * 2);
  const pcm = new DataView(bytes.buffer);
  for (let i = 0; i < samples.length; i++) {
    const value = Math.max(-32768, Math.min(32767, Math.round(samples[i] * 32768)));
    pcm.setInt16(i * 2, value, true);
  }
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return btoa(binary);
}

function decodeSpeech(audio) {
  if (typeof audio !== "string" || !audio || audio.length > 1920000 || audio.length % 4) {
    throw new Error("INVALID_AUDIO");
  }
  const bytes = atob(audio);
  if (!bytes.length || bytes.length % 2 || btoa(bytes) !== audio) throw new Error("INVALID_AUDIO");
  const samples = new Float32Array(bytes.length / 2);
  for (let i = 0; i < samples.length; i++) {
    const pair = bytes.charCodeAt(i * 2) | (bytes.charCodeAt(i * 2 + 1) << 8);
    samples[i] = (pair >= 32768 ? pair - 65536 : pair) / 32768;
  }
  return samples;
}

async function request(desktop, payload) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  const timer = setTimeout(cancel, 95000);
  desktop.signal.addEventListener("abort", cancel, { once: true });
  try {
    if (desktop.signal.aborted) throw new Error("VOICE_STOPPED");
    const response = await desktop.post(JSON.stringify(payload), controller.signal);
    if (!response || response.status === 401 || response.status === 403) throw new Error("VOICE_AUTH");
    if (response.status === 429) throw new Error("VOICE_BUSY");
    if (response.status === 503) throw new Error("VOICE_UNAVAILABLE");
    const data = await response.json();
    if (controller.signal.aborted) throw new Error("VOICE_STOPPED");
    if (response.status === 404 && data?.error === "VOICE_NOT_FOUND") return null;
    if (!response.ok || data?.provider !== "local-qwen-voice" || data.action !== payload.action) {
      throw new Error("VOICE_UNAVAILABLE");
    }
    return data;
  } catch (error) {
    if (controller.signal.aborted && !desktop.signal.aborted) throw new Error("VOICE_TIMEOUT");
    throw error;
  } finally {
    clearTimeout(timer);
    desktop.signal.removeEventListener("abort", cancel);
  }
}

// A missing text requests preparation only (save or first preview). The ID
// stays on the individual recording and is never a global "current voice".
export async function tryDesktopVoice(reference, getSamples, text, desktop, onStatus) {
  if (!desktop || desktop.fallback || reference.preset) return null;
  const prepare = async () => {
    onStatus?.("speech.qwenPreparing");
    const audio = encodeReference(getSamples(), reference.sampleRate);
    const data = await request(desktop, { action: "prepare", audio });
    if (!validId(data?.voiceId) || typeof data.transcript !== "string"
      || !data.transcript.trim() || data.transcript.length > 600) {
      throw new Error("INVALID_VOICE");
    }
    reference.qwenVoiceId = data.voiceId;
    await desktop.onPrepared?.(data);
  };
  const speak = () => {
    onStatus?.("speech.qwenGenerating");
    return request(desktop, { action: "speak", voiceId: reference.qwenVoiceId, text });
  };

  try {
    if (text !== undefined && !englishText(text)) {
      if (desktop.requireDesktop) throw new Error("VOICE_TEXT");
      desktop.fallback = "speech.qwenTextFallback";
      return null;
    }
    if (!validId(reference.qwenVoiceId)) await prepare();
    if (text === undefined) return true;
    let result = await speak();
    if (!result) {
      // The computer can forget a saved prompt. Rebuild it once, only when
      // that specific recording is used again with desktop mode enabled.
      await prepare();
      result = await speak();
    }
    return decodeSpeech(result?.audio);
  } catch (error) {
    // A deliberate stop or an account switch must not start another voice.
    if (desktop.signal.aborted || error?.message === "TASK_OWNER_CHANGED") throw error;
    // A comparison must not play an entirely different voice after a failure.
    // For normal lesson reading continue to offer the offline fallback.
    if (desktop.requireDesktop) {
      if (["VOICE_AUTH", "VOICE_BUSY", "VOICE_TIMEOUT", "VOICE_TEXT"].includes(error?.message)) throw error;
      throw new Error("VOICE_UNAVAILABLE");
    }
    desktop.fallback = "speech.qwenFallback";
    return null;
  }
}
