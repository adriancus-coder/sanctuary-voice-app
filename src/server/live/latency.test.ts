import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { SpeechOnsetDetector, FirstAudioLatency } from './latency.ts';

const LOUD = 0.1;
const QUIET = 0.001;

describe('SpeechOnsetDetector', () => {
  it('notes an onset when speech begins after enough quiet, not inside a sentence', () => {
    const d = new SpeechOnsetDetector({ quietMs: 600 });
    const onset = () => d.onset; // read afresh each time (no narrowing across calls)
    assert.equal(onset(), null);
    d.onFrame(LOUD, 20, 1000); // first speech ever
    assert.deepEqual(onset(), { seq: 1, atMs: 1000 });
    d.onFrame(QUIET, 200, 1200); // a short breath
    d.onFrame(LOUD, 20, 1220); // same sentence continues
    assert.equal(onset()?.seq, 1);
    d.onFrame(QUIET, 700, 1920); // a real pause
    d.onFrame(LOUD, 20, 1940);
    assert.deepEqual(onset(), { seq: 2, atMs: 1940 });
  });
});

describe('FirstAudioLatency', () => {
  it('measures onset → first translated audio and smooths further samples', () => {
    const l = new FirstAudioLatency({ smoothing: 0.5 });
    assert.equal(l.valueMs, null);
    l.onOutput(3000, { seq: 1, atMs: 1000 });
    assert.equal(l.valueMs, 2000);
    l.onOutput(3020, { seq: 1, atMs: 1000 }); // more of the same burst: not a new sample
    assert.equal(l.samples, 1);
    l.onOutput(9000, { seq: 2, atMs: 6000 }); // 3000 ms, smoothed with 2000
    assert.equal(l.valueMs, 2500);
  });

  it('skips an onset that lands while earlier translation is still coming out', () => {
    const l = new FirstAudioLatency();
    l.onOutput(1000, { seq: 1, atMs: 0 });
    l.onOutput(1100, { seq: 1, atMs: 0 });
    // Onset 2 at 1150, but output never went quiet: no sample, and it is not reused later.
    l.onOutput(1200, { seq: 2, atMs: 1150 });
    assert.equal(l.samples, 1);
    l.onOutput(5000, { seq: 2, atMs: 1150 });
    assert.equal(l.samples, 1);
  });

  it('does not believe an absurd sample', () => {
    const l = new FirstAudioLatency({ maxMs: 30_000 });
    l.onOutput(100_000, { seq: 1, atMs: 0 });
    assert.equal(l.valueMs, null);
  });

  it('ignores onsets from before it existed (a restarted engine)', () => {
    const l = new FirstAudioLatency();
    l.skipOnsetsUpTo(3);
    l.onOutput(7200, { seq: 3, atMs: 1000 }); // heard by the old engine: not paired
    assert.equal(l.valueMs, null);
    l.onOutput(9500, { seq: 4, atMs: 9000 });
    assert.equal(l.valueMs, 500);
  });
});

