import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import {
  DEFAULT_PROCESSING,
  SPEECH_PRESET,
  captureConstraints,
  chainActive,
  clampGainDb,
  effectiveNoise,
  gainOfDb,
  gateStep,
  isDefault,
  limiterOn,
  meterOfRms,
  needsRecapture,
  parseProcessing,
  stepGain,
  type GateState,
} from './mic-processing.ts';
import { gateWorkletSource } from './gate-worklet.ts';

describe('mic processing settings', () => {
  it('defaults change nothing: raw feed, browser processing off', () => {
    assert.equal(chainActive(DEFAULT_PROCESSING), false);
    assert.equal(isDefault(DEFAULT_PROCESSING), true);
    assert.deepEqual(captureConstraints(DEFAULT_PROCESSING, false), { echoCancellation: false, noiseSuppression: false, autoGainControl: false });
    assert.equal(captureConstraints(DEFAULT_PROCESSING, true)['voiceIsolation'], false);
  });

  it('reads a saved choice safely, field by field', () => {
    assert.deepEqual(parseProcessing(null), DEFAULT_PROCESSING);
    assert.deepEqual(parseProcessing('not json'), DEFAULT_PROCESSING);
    assert.deepEqual(parseProcessing('42'), DEFAULT_PROCESSING);
    const p = parseProcessing(JSON.stringify({ noise: 'voice', gainDb: 7, highPass: 120, gate: -50, compressor: true, echo: 'yes', limiter: 1 }));
    assert.equal(p.noise, 'voice');
    assert.equal(p.gainDb, 6, 'snapped to a 3 dB step');
    assert.equal(p.highPass, 120);
    assert.equal(p.gate, -50);
    assert.equal(p.compressor, true);
    assert.equal(p.echo, false, 'a non-boolean falls back');
    assert.equal(p.limiter, false);
    assert.equal(parseProcessing(JSON.stringify({ highPass: 95, gate: -7, noise: 'loud' })).highPass, 0);
    assert.equal(parseProcessing(JSON.stringify({ gate: -7 })).gate, null);
    assert.equal(parseProcessing(JSON.stringify({ noise: 'loud' })).noise, 'off');
  });

  it('keeps the gain inside −12 … +24 dB in 3 dB steps', () => {
    assert.equal(clampGainDb(100), 24);
    assert.equal(clampGainDb(-100), -12);
    assert.equal(clampGainDb(Number.NaN), 0);
    assert.equal(stepGain(0, 1), 3);
    assert.equal(stepGain(24, 1), 24);
    assert.equal(stepGain(-12, -1), -12);
    assert.equal(gainOfDb(0), 1);
    assert.ok(Math.abs(gainOfDb(6) - 1.995) < 0.01);
  });

  it('turns our chain on only when something is set, and the limiter with any boost', () => {
    assert.equal(chainActive({ ...DEFAULT_PROCESSING, gainDb: -3 }), true);
    assert.equal(chainActive({ ...DEFAULT_PROCESSING, noise: 'browser' }), false, 'browser processing needs no chain');
    assert.equal(limiterOn({ ...DEFAULT_PROCESSING, gainDb: 3 }), true);
    assert.equal(limiterOn({ ...DEFAULT_PROCESSING, gainDb: -3 }), false);
    assert.equal(limiterOn(SPEECH_PRESET), true);
  });

  it('falls back from voice isolation to plain suppression where unsupported', () => {
    const p = { ...DEFAULT_PROCESSING, noise: 'voice' as const };
    assert.equal(effectiveNoise(p, false), 'browser');
    assert.deepEqual(captureConstraints(p, false), { echoCancellation: false, noiseSuppression: true, autoGainControl: false });
    assert.equal(captureConstraints(p, true)['voiceIsolation'], true);
  });

  it('captures again only for the browser processing', () => {
    assert.equal(needsRecapture(DEFAULT_PROCESSING, { ...DEFAULT_PROCESSING, gainDb: 9, gate: -40 }), false);
    assert.equal(needsRecapture(DEFAULT_PROCESSING, { ...DEFAULT_PROCESSING, noise: 'browser' }), true);
    assert.equal(needsRecapture(DEFAULT_PROCESSING, { ...DEFAULT_PROCESSING, autoGain: true }), true);
  });

  it('meters on the same −60 … 0 dB scale as the microphone', () => {
    assert.equal(meterOfRms(0), 0);
    assert.equal(meterOfRms(1), 1);
    assert.ok(Math.abs(meterOfRms(0.1) - 2 / 3) < 1e-9);
  });
});

describe('noise gate', () => {
  const run = (state: GateState, db: number, ms: number): void => {
    for (let t = 0; t < ms; t += 10) gateStep(state, db, 10, -50, 6, 400);
  };

  it('opens at once and holds through short pauses', () => {
    const s: GateState = { open: false, belowMs: 0 };
    gateStep(s, -30, 3, -50, 6, 400);
    assert.equal(s.open, true);
    run(s, -70, 300);
    assert.equal(s.open, true, 'a 300 ms pause between words stays open');
    run(s, -30, 10);
    run(s, -70, 390);
    assert.equal(s.open, true, 'speech resets the hold');
    run(s, -70, 20);
    assert.equal(s.open, false);
  });

  it('does not close in the hysteresis band just under the threshold', () => {
    const s: GateState = { open: true, belowMs: 0 };
    run(s, -53, 2000);
    assert.equal(s.open, true);
    run(s, -45, 10);
    run(s, -57, 500);
    assert.equal(s.open, false);
  });

  it('builds a worklet source that parses and carries the gate', () => {
    const src = gateWorkletSource();
    assert.match(src, /registerProcessor\('sv-noise-gate'/);
    // Runs as a script with stand-ins for the worklet globals, and hands back the copied gate.
    const registered: string[] = [];
    const sandbox = { AudioWorkletProcessor: Object, registerProcessor: (name: string) => registered.push(name), sampleRate: 48000 };
    const step = runInNewContext(`${src}; gateStep`, sandbox) as typeof gateStep;
    assert.deepEqual(registered, ['sv-noise-gate']);
    const s: GateState = { open: false, belowMs: 0 };
    step(s, -20, 3, -50, 6, 400);
    assert.equal(s.open, true);
  });
});
