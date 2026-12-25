import assert from "node:assert/strict";
import { test } from "node:test";
import { changeTempo } from "../js/speech-tempo.mjs";

const sampleRate = 24000;
const rates = [0.5, 0.8, 1.3];
const sine = (frequency, seconds, hz = sampleRate) =>
  Float32Array.from({ length: seconds * hz }, (_, i) => 0.7 * Math.sin(0.4 + 2 * Math.PI * frequency * i / hz));

// Measure spectral energy directly with Goertzel, independently of WSOLA.
function powerAt(signal, frequency, hz = sampleRate) {
  const c = 2 * Math.cos(2 * Math.PI * frequency / hz);
  let first = 0;
  let second = 0;
  for (let i = 0; i < signal.length; i++) {
    const next = signal[i] + first * c - second;
    second = first;
    first = next;
  }
  return first * first + second * second - c * first * second;
}

test("short and long decoder chunks retain pitch at slow and fast reading rates", () => {
  for (const seconds of [0.24, 0.96]) {
    for (const f of [73, 110, 196, 223, 330, 440]) {
      const input = sine(f, seconds);
      const original = input.slice();
      for (const rate of rates) {
        const result = changeTempo(input, sampleRate, rate);
        const label = `${seconds}s, ${f} Hz, speed ${rate}`;
        assert.ok(result instanceof Float32Array);
        assert.equal(result.length, Math.round(input.length / rate), label);
        assert.ok(result.every(x => Number.isFinite(x) && Math.abs(x) <= 0.701), label);
        let bestFrequency = 0;
        let peak = 0;
        for (let frequency = 30; frequency <= 580; frequency++) {
          const power = powerAt(result, frequency);
          if (power > peak) {
            bestFrequency = frequency;
            peak = power;
          }
        }
        assert.ok(Math.abs(bestFrequency - f) <= 2, `${label} measured ${bestFrequency} Hz`);
        assert.ok(peak > 10 * powerAt(result, f * rate), label);
      }
      assert.deepEqual(input, original);
    }
  }
});

test("the waveform at adjacent chunk boundaries stays continuous without clipping or fades", () => {
  const source = sine(173, 1.2);
  const split = Math.round(0.24 * sampleRate);
  for (const rate of rates) {
    const first = changeTempo(source.subarray(0, split), sampleRate, rate);
    const second = changeTempo(source.subarray(split), sampleRate, rate);
    assert.equal(first.at(-1), source[split - 1]);
    assert.equal(second[0], source[split]);
    for (const chunk of [first, second]) {
      for (let i = 1; i < chunk.length; i++) {
        assert.ok(Math.abs(chunk[i] - chunk[i - 1]) < 0.04, `jump at sample ${i}, rate ${rate}`);
      }
    }
  }
});

test("voiced segments move with tempo, leaving surrounding silence intact", () => {
  const input = sine(170, 0.96);
  input.fill(0, 0, 0.35 * sampleRate);
  input.fill(0, 0.5 * sampleRate);
  for (const rate of rates) {
    const result = changeTempo(input, sampleRate, rate);
    const voiced = x => Math.abs(x) > 0.1;
    const start = result.findIndex(voiced) / sampleRate;
    const end = result.findLastIndex(voiced) / sampleRate;
    assert.ok(Math.abs(start - 0.35 / rate) < 0.04);
    assert.ok(Math.abs(end - 0.5 / rate) < 0.04);
    assert.ok(changeTempo(new Float32Array(5760), sampleRate, rate).every(x => x === 0));
  }
});

test("native speed, clamping, tiny tails and other sample rates", () => {
  const x = sine(130, 0.24);
  assert.deepEqual(changeTempo(x, sampleRate, 1), x);
  assert.deepEqual(changeTempo(x, sampleRate, NaN), x);
  assert.equal(changeTempo(x, sampleRate, 0).length, x.length * 2);
  assert.equal(changeTempo(x, sampleRate, 2).length, Math.round(x.length / 1.3));
  for (const hz of [16000, 44100, 48000]) {
    for (const rate of rates) {
      const input = sine(196, 0.24, hz);
      const result = changeTempo(input, hz, rate);
      assert.ok(powerAt(result, 196, hz) > 10 * powerAt(result, 196 * rate, hz));
      for (let n = 0; n < 100; n++) {
        const tiny = changeTempo(input.subarray(0, n), hz, rate);
        assert.equal(tiny.length, Math.round(n / rate));
        assert.ok(tiny.every(Number.isFinite));
      }
    }
  }
});
