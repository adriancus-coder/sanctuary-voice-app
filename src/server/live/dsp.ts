/**
 * Pitch-preserving time-stretch by overlap-add (OLA with a Hann window).
 *
 * The pacer speeds translated audio up to 1.15× to catch up with a fast
 * speaker. Dropping or resampling samples would raise the pitch (a chipmunk
 * voice); OLA instead re-spaces short overlapping windows of the original
 * samples, so the voice keeps its pitch and only its duration changes. This is
 * the time-domain building block; a WSOLA cross-correlation search would reduce
 * the slight phasiness further and is a natural refinement.
 *
 * `timeStretch(input, rate, targetSamples)` returns exactly `targetSamples`
 * samples of PCM16. Equal length is a straight copy; empty input is silence.
 */
export function timeStretch(input: Int16Array, _rate: number, targetSamples: number): Int16Array {
  if (targetSamples <= 0) return new Int16Array(0);
  if (input.length === 0) return new Int16Array(targetSamples);
  if (input.length === targetSamples) return input.slice();

  const frame = Math.max(64, Math.min(512, Math.floor(Math.min(input.length, targetSamples) / 2)));
  const synthHop = Math.max(1, Math.floor(frame / 2)); // 50% overlap
  // Map output position back to input position so the whole input is covered.
  const ratio = (input.length - frame) / Math.max(1, targetSamples - frame);
  const win = hann(frame);

  const acc = new Float64Array(targetSamples);
  const norm = new Float64Array(targetSamples);
  for (let synthPos = 0; synthPos < targetSamples; synthPos += synthHop) {
    const anaPos = Math.round(synthPos * ratio);
    for (let i = 0; i < frame; i++) {
      const so = synthPos + i;
      const si = anaPos + i;
      if (so >= targetSamples || si >= input.length || si < 0) break;
      const w = win[i] ?? 0;
      acc[so] = (acc[so] ?? 0) + (input[si] ?? 0) * w;
      norm[so] = (norm[so] ?? 0) + w;
    }
  }

  const out = new Int16Array(targetSamples);
  for (let i = 0; i < targetSamples; i++) {
    const n = norm[i] ?? 0;
    const v = n > 1e-6 ? (acc[i] ?? 0) / n : 0;
    out[i] = v > 32767 ? 32767 : v < -32768 ? -32768 : Math.round(v);
  }
  return out;
}

function hann(n: number): Float64Array {
  const w = new Float64Array(n);
  for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
  return w;
}
