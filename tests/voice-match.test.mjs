import assert from "node:assert/strict";
import { matchVoice } from "../js/voice-match.mjs";

const rate = 24000;
const tone = (hz, seconds = 2, harmonic = 0.04) => Float32Array.from(
  { length: rate * seconds }, (_, i) => 0.29 * Math.sin(2 * Math.PI * hz * i / rate)
    + harmonic * Math.sin(6 * Math.PI * hz * i / rate)
);
function pitch(samples) {
  let crossings = 0;
  for (let i = 1; i < samples.length; i++) {
    if (samples[i - 1] < 0 && samples[i] >= 0) crossings++;
  }
  return crossings / (samples.length / rate);
}
const rms = samples => Math.sqrt(samples.reduce((sum, v) => sum + v * v, 0) / samples.length);
const reference = { samples: tone(200, 5), sampleRate: rate };
const copy = reference.samples.slice();
for (const hz of [175, 225]) {
  const input = tone(hz);
  const original = input.slice();
  const out = matchVoice(reference, input, rate);
  assert.notEqual(out, input);
  assert.equal(out.length, input.length);
  assert.ok(out.every(sample => Number.isFinite(sample) && Math.abs(sample) <= 0.981));
  assert.ok(Math.abs(rms(input) - rms(out)) < 0.001);
  const corrected = pitch(out);
  assert.ok(Math.abs(200 - corrected) < Math.abs(200 - hz));
  assert.ok(Math.abs(12 * Math.log2(corrected / hz)) < 1.1);
  assert.deepEqual(input, original);
  assert.deepEqual(reference.samples, copy);
}

const same = tone(200);
assert.equal(matchVoice(reference, same, rate), same);
const bright = tone(200, 2, 0.24);
assert.notEqual(matchVoice(reference, bright, rate), bright);
for (const samples of [tone(225, 0.3), new Float32Array(rate * 2), new Float32Array(rate).fill(0.2)]) {
  assert.equal(matchVoice(reference, samples, rate), samples);
}
for (const ref of [{ preset: "alba" }, { ...reference, matchOriginal: false },
  { samples: new Float32Array(rate * 5), sampleRate: rate }]) {
  assert.equal(matchVoice(ref, bright, rate), bright);
}
assert.equal(matchVoice(reference, bright, 44100), bright);
console.log("Bounded voice calibration, duration, gain and original recording preservation passed.");
