/// <reference types="node" />
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Backoff, backoffDelayMs } from './backoff.ts';

function manualTimers(): { timers: Map<number, () => void>; setTimer: (run: () => void) => number; clearTimer: (h: unknown) => void; fire: () => void } {
  const timers = new Map<number, () => void>();
  let next = 0;
  return {
    timers,
    setTimer: (run) => {
      timers.set(++next, run);
      return next;
    },
    clearTimer: (h) => {
      timers.delete(h as number);
    },
    fire: () => {
      const all = [...timers.values()];
      timers.clear();
      for (const run of all) run();
    },
  };
}

describe('microphone retry backoff', () => {
  it('doubles from 1 s up to 30 s, with jitter around the plain value', () => {
    const mid = () => 0.5;
    assert.deepEqual(
      [1, 2, 3, 4, 5, 6, 7].map((a) => backoffDelayMs(a, 1000, 30_000, 0.2, mid)),
      [1000, 2000, 4000, 8000, 16_000, 30_000, 30_000],
    );
    assert.equal(backoffDelayMs(1, 1000, 30_000, 0.2, () => 0), 800);
    assert.equal(backoffDelayMs(1, 1000, 30_000, 0.2, () => 1), 1200);
  });

  it('keeps only one attempt pending and counts failures until reset', () => {
    const t = manualTimers();
    const backoff = new Backoff({ random: () => 0.5, setTimer: t.setTimer, clearTimer: t.clearTimer });
    let runs = 0;
    assert.equal(
      backoff.schedule(() => runs++),
      1000,
    );
    assert.equal(
      backoff.schedule(() => runs++),
      2000,
    );
    assert.equal(t.timers.size, 1, 'the earlier attempt was replaced');
    t.fire();
    assert.equal(runs, 1);
    assert.equal(backoff.pending, false);
    assert.equal(backoff.attempts, 2);

    backoff.schedule(() => runs++);
    backoff.cancel();
    assert.equal(t.timers.size, 0);
    assert.equal(backoff.attempts, 3, 'cancel keeps the count');

    backoff.reset();
    assert.equal(
      backoff.schedule(() => runs++),
      1000,
      'after a success it starts over',
    );
  });
});
