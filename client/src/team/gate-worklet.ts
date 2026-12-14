/**
 * The noise gate as an AudioWorklet, built from a string so it needs no extra
 * file in the build. It runs on the audio thread, so it keeps working when the
 * operator's tab is in the background (timers there are slowed to once a second,
 * which would chop words).
 *
 * The decision itself is `gateStep` from mic-processing.ts, copied in by its
 * source text; the worklet only measures each 128-sample block and moves the
 * gain smoothly (fast to open, slow to close).
 */
import { GATE_FLOOR, GATE_HOLD_MS, GATE_HYSTERESIS_DB, gateStep } from './mic-processing.ts';

export const GATE_PROCESSOR = 'sv-noise-gate';

export function gateWorkletSource(): string {
  return `
const gateStep = ${gateStep.toString()};
class SvNoiseGate extends AudioWorkletProcessor {
  constructor() {
    super();
    this.threshold = -50;
    this.state = { open: true, belowMs: 0 };
    this.gain = 1;
    this.reported = null;
    this.sinceReport = 0;
    this.port.onmessage = (e) => { if (typeof e.data.threshold === 'number') this.threshold = e.data.threshold; };
  }
  process(inputs, outputs) {
    const input = inputs[0];
    const output = outputs[0];
    if (!input || input.length === 0 || !output) return true;
    const frames = input[0].length;
    let sum = 0;
    for (let i = 0; i < frames; i++) sum += input[0][i] * input[0][i];
    const rms = Math.sqrt(sum / frames);
    const db = rms > 0 ? 20 * Math.log10(rms) : -100;
    const blockMs = (frames / sampleRate) * 1000;
    gateStep(this.state, db, blockMs, this.threshold, ${String(GATE_HYSTERESIS_DB)}, ${String(GATE_HOLD_MS)});
    const target = this.state.open ? 1 : ${String(GATE_FLOOR)};
    // About 2 ms to open, 80 ms to close.
    const coef = target > this.gain ? 1 - Math.exp(-1 / (0.002 * sampleRate)) : 1 - Math.exp(-1 / (0.08 * sampleRate));
    for (let ch = 0; ch < output.length; ch++) {
      const src = input[ch] || input[0];
      const dst = output[ch];
      let g = this.gain;
      for (let i = 0; i < frames; i++) {
        g += (target - g) * coef;
        dst[i] = src[i] * g;
      }
      if (ch === output.length - 1) this.gain = g;
    }
    this.sinceReport += blockMs;
    if (this.reported !== this.state.open || this.sinceReport > 250) {
      this.reported = this.state.open;
      this.sinceReport = 0;
      this.port.postMessage({ open: this.state.open });
    }
    return true;
  }
}
registerProcessor('${GATE_PROCESSOR}', SvNoiseGate);
`;
}
