// The Worker and desktop bridge enforce the same fixed protocol. Audio is raw
// 24 kHz mono signed PCM16LE. Allow room for the JSON envelope and request ID.
export const VOICE_TIMEOUT = 90_000;
export const VOICE_REQUEST_BYTES = 640_000 + 1024;
export const VOICE_REPLY_BYTES = 1_920_000 + 1024;

function pcm(value, minBytes, maxBytes) {
  if (typeof value !== "string" || value.length % 4 || value.length > maxBytes * 4 / 3) return false;
  const padding = value.endsWith("==") ? 2 : value.endsWith("=") ? 1 : 0;
  const bytes = value.length / 4 * 3 - padding;
  if (bytes < minBytes || bytes > maxBytes || bytes % 2) return false;
  // Canonical base64 has zero unused bits in the final character.
  const end = value.length - padding;
  if (padding === 2 && !/[AQgw]/.test(value[end - 1])) return false;
  if (padding === 1 && !/[AEIMQUYcgkosw048]/.test(value[end - 1])) return false;
  return !/[^A-Za-z0-9+/]/.test(value.slice(0, end));
}

const voiceId = (id) => typeof id === "string" && /^[a-f0-9]{64}$/.test(id);

export function validVoiceRequest(body, allowCheck = false) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return false;
  const count = Object.keys(body).length;
  if (body.action === "check") return allowCheck && count === 1;
  if (body.action === "prepare") return count === 2 && pcm(body.audio, 144_000, 480_000);
  return body.action === "speak" && count === 3 && voiceId(body.voiceId)
    && typeof body.text === "string" && body.text.length <= 280 && /[A-Za-z]/.test(body.text)
    && /^[\p{Script=Latin}0-9 .,;:!?'"’‘“”()…%&$£€+#@=\/–—-]+$/u.test(body.text);
}

export function validVoiceResult(action, value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const count = Object.keys(value).length;
  if (value.error === "VOICE_NOT_FOUND") return action === "speak" && count === 1;
  if (value.provider !== "local-qwen-voice" || value.action !== action) return false;
  if (action === "check") return count === 3 && value.ready === true;
  if (action === "prepare") return count === 4 && voiceId(value.voiceId)
    && typeof value.transcript === "string" && value.transcript.length <= 600 && Boolean(value.transcript.trim());
  return action === "speak" && count === 3 && pcm(value.audio, 2, 1_440_000);
}
