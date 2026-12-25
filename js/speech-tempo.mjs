// WSOLA for one mono speech chunk. Read each grain at the original sample
// rate and vary its position, so slower speech does not lower the voice.
function findMatch(input, output, offset, overlap, target, radius, min, max, stride) {
  const left = Math.max(min, target - radius);
  const right = Math.min(max, target + radius);
  let best = Math.max(left, target);

  function scan(start, end, step) {
    let power = 0;
    for (let i = 0; i < overlap; i += step) power += output[offset + i] ** 2;
    if (power < 1e-10) return;
    let high = -Infinity;
    for (let pos = start; pos <= end; pos += step) {
      let dot = 0;
      let energy = 0;
      for (let i = 0; i < overlap; i += step) {
        const x = input[pos + i];
        dot += x * output[offset + i];
        energy += x * x;
      }
      // Prefer similar amplitudes and, for near ties, the expected time.
      const score = (2 * dot) / (power + energy) - 0.04 * ((pos - target) / radius) ** 2;
      if (score > high) {
        high = score;
        best = pos;
      }
    }
  }

  // A coarse search keeps the CPU cost down on phones. Refine to a single
  // sample using the full bandwidth around the winning position.
  scan(left, right, stride);
  if (stride > 1) scan(Math.max(left, best - stride), Math.min(right, best + stride), 1);
  return best;
}

export function changeTempo(samples, sampleRate, rate) {
  const speed = Number.isFinite(rate) ? Math.max(0.5, Math.min(1.3, rate)) : 1;
  if (!samples.length || speed === 1) return samples;
  const length = Math.round(samples.length / speed);
  const output = new Float32Array(length);
  const frame = Math.min(Math.round(sampleRate * 0.04), Math.floor(Math.min(samples.length, length) / 3));
  if (frame < 4) {
    // Not enough samples for overlapping grains.
    for (let i = 0; i < length; i++) {
      output[i] = samples[Math.round(i * (samples.length - 1) / Math.max(1, length - 1))];
    }
    return output;
  }
  const radius = Math.max(1, Math.floor(frame * 0.3));
  const stride = Math.max(1, Math.round(sampleRate / 8000));
  const sourceSpan = samples.length - frame;
  const outputSpan = length - frame;
  const steps = Math.ceil(outputSpan / (frame / 2));

  // Anchor both ends in the original waveform. Adjacent decoder chunks
  // retain their exact boundary samples, even when processed separately.
  output.set(samples.subarray(0, frame));
  let offset = 0;
  let position = 0;
  for (let step = 1; step <= steps; step++) {
    const next = Math.round(step * outputSpan / steps);
    const overlap = offset + frame - next;
    const target = Math.round(step * sourceSpan / steps);
    position = step === steps ? sourceSpan
      : findMatch(samples, output, next, overlap, target, radius, position, sourceSpan, stride);
    for (let i = 0; i < overlap; i++) {
      const mix = 0.5 - 0.5 * Math.cos(Math.PI * i / (overlap - 1));
      output[next + i] += (samples[position + i] - output[next + i]) * mix;
    }
    output.set(samples.subarray(position + overlap, position + frame), next + overlap);
    offset = next;
  }
  return output;
}
