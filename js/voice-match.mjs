// Local, bounded compensation for differences between a recorded voice and
// its synthesized speech. No analysis or audio is saved or sent anywhere.
import { changeTempo } from "./speech-tempo.mjs?v=20261227timbre";

const profiles = new WeakMap();
const RATE = 24000;
const bands = [210, 500, 1100, 2400, 5000];
const clamp = (x, min, max) => Math.max(min, Math.min(max, x));

// Estimate pitch from a short normalized autocorrelation. Average down to
// 6 kHz first. Prefer the first strong peak over an octave below it.
function fundamental(input, offset, frame, scores) {
  let mean = 0;
  for (let i = 0; i < frame.length; i++) {
    const k = offset + i * 4;
    frame[i] = (input[k] + input[k + 1] + input[k + 2] + input[k + 3]) * 0.25;
    mean += frame[i];
  }
  mean /= frame.length;
  let energy = 0;
  for (let i = 0; i < frame.length; i++) {
    frame[i] -= mean;
    energy += frame[i] * frame[i];
  }
  if (energy < 0.0001 * frame.length) return 0;
  let left = energy, right = energy, best = 0;
  for (let lag = 1; lag < scores.length; lag++) {
    left -= frame[frame.length - lag] ** 2;
    right -= frame[lag - 1] ** 2;
    if (lag < 14) continue;
    let cross = 0;
    for (let i = lag; i < frame.length; i++) cross += frame[i] * frame[i - lag];
    scores[lag] = 2 * cross / (left + right + 1e-10);
    best = Math.max(best, scores[lag]);
  }
  const threshold = Math.max(0.73, best * 0.91);
  for (let lag = 15; lag < scores.length - 1; lag++) {
    const a = scores[lag - 1], b = scores[lag], c = scores[lag + 1];
    if (b >= threshold && b > a && b >= c) {
      const delta = (a - c) / (2 * (a - 2 * b + c));
      return 6000 / (lag + delta);
    }
  }
  return 0;
}

// Band-pass measurements and broad peaking filters use the same centres.
function filter(frequency, db) {
  const w = 2 * Math.PI * frequency / RATE;
  const gain = 10 ** ((db || 0) / 40);
  const alpha = Math.sin(w) / 2.3;
  const norm = 1 / (1 + alpha / gain);
  const a1 = -2 * Math.cos(w) * norm;
  const a2 = (1 - alpha / gain) * norm;
  if (db === undefined) return [alpha * norm, 0, -alpha * norm, a1, a2];
  return [(1 + alpha * gain) * norm, a1, (1 - alpha * gain) * norm, a1, a2];
}
const analysisFilters = bands.map(hz => filter(hz));

function bandEnergy(input, start, length, [b0, , b2, a1, a2]) {
  // A second pass rejects the much louder fundamental in the upper bands.
  let last = 0, before = 0, last2 = 0, before2 = 0, energy = 0;
  for (let i = start + 2; i < start + length; i++) {
    const v = b0 * input[i] + b2 * input[i - 2] - a1 * last - a2 * before;
    const y = b0 * v + b2 * before - a1 * last2 - a2 * before2;
    before = last;
    last = v;
    before2 = last2;
    last2 = y;
    if (i >= start + 120) energy += y * y;
  }
  return energy;
}

function profile(input) {
  const frame = new Float32Array(288);
  const scores = new Float32Array(84);
  const size = frame.length * 4;
  const stride = Math.max(600, Math.ceil(input.length / 100));
  const pitches = [];
  const levels = bands.map(() => 0);
  for (let start = 0; start + size <= input.length; start += stride) {
    const pitch = fundamental(input, start, frame, scores);
    if (pitch) pitches.push(pitch);
    // Include unvoiced consonants when comparing brightness. Their lack of
    // periodicity disqualifies them for pitch estimates only.
    for (let i = 0; i < levels.length; i++) {
      levels[i] += bandEnergy(input, start, size, analysisFilters[i]);
    }
  }
  // Without enough voiced frames there is no reliable reference for a match.
  if (pitches.length < 12) return null;
  pitches.sort((a, b) => a - b);
  const f0 = pitches[Math.floor(pitches.length / 2)];
  const total = levels.reduce((sum, x) => sum + x, 0);
  return { f0, db: levels.map(x => 10 * Math.log10(x / total + 1e-8)) };
}

function equalize(samples, [b0, b1, b2, a1, a2]) {
  let z1 = 0, z2 = 0;
  for (let i = 0; i < samples.length; i++) {
    const x = samples[i];
    const y = b0 * x + z1;
    z1 = b1 * x - a1 * y + z2;
    z2 = b2 * x - a2 * y;
    samples[i] = y;
  }
}

function shiftPitch(input, ratio) {
  // Alter the pitch without shortening words. Keep the correction small
  // enough to preserve the speaker's natural changes in intonation.
  const stretched = changeTempo(input, RATE, 1 / ratio);
  const out = new Float32Array(input.length);
  const scale = (stretched.length - 1) / (out.length - 1);
  for (let i = 0; i < out.length; i++) {
    const pos = i * scale;
    const k = Math.floor(pos), f = pos - k;
    const a = stretched[Math.max(0, k - 1)], b = stretched[k];
    const c = stretched[Math.min(k + 1, stretched.length - 1)];
    const d = stretched[Math.min(k + 2, stretched.length - 1)];
    out[i] = b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a)));
  }
  return out;
}

export function matchVoice(reference, samples, sampleRate) {
  if (!reference?.samples || reference.preset || reference.matchOriginal === false ||
      reference.sampleRate !== RATE || sampleRate !== RATE ||
      samples.length < RATE * 0.85 || samples.length > RATE * 30) return samples;
  if (!profiles.has(reference.samples)) profiles.set(reference.samples, profile(reference.samples));
  const target = profiles.get(reference.samples);
  if (!target) return samples;
  const source = profile(samples);
  if (!source) return samples;

  // Ignore small pitch changes due to stress and large octave ambiguities.
  const semitones = 12 * Math.log2(target.f0 / source.f0);
  const adjust = Math.abs(semitones) > 0.75 && Math.abs(semitones) < 5;
  const result = adjust ? shiftPitch(samples, 2 ** (clamp(semitones * 0.55, -1, 1) / 12)) : samples.slice();
  const spectrum = adjust ? profile(result) || source : source;
  const gains = target.db.map((db, i) => clamp((db - spectrum.db[i]) * 0.5, -2, 2));
  if (!adjust && gains.every(g => Math.abs(g) < 0.75)) return samples;
  gains.forEach((g, i) => {
    if (Math.abs(g) >= 0.75) equalize(result, filter(bands[i], g));
  });
  let before = 0, after = 0, peak = 0;
  for (let i = 0; i < result.length; i++) {
    before += samples[i] ** 2;
    after += result[i] ** 2;
    peak = Math.max(peak, Math.abs(result[i]));
  }
  if (!Number.isFinite(after) || !after) return samples;
  const volume = Math.min(Math.sqrt(before / after), 0.98 / peak);
  for (let i = 0; i < result.length; i++) result[i] *= volume;
  return result;
}
