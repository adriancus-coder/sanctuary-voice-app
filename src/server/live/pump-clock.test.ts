import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { framesDue, wallClockScheduler, MAX_BURST_FRAMES } from './pump-clock.ts';

describe('framesDue', () => {
  it('runs nothing before the first frame is due', () => {
    assert.deepEqual(framesDue(19, 20, 0), { frames: 0, resync: false });
  });

  it('makes up frames a late timer missed', () => {
    // 103 ms elapsed, 3 run so far: frames 4 and 5 are due.
    assert.deepEqual(framesDue(103, 20, 3), { frames: 2, resync: false });
  });

  it('caps a long stall and asks to resync instead of bursting it all out', () => {
    assert.deepEqual(framesDue(5000, 20, 0), { frames: MAX_BURST_FRAMES, resync: true });
  });
});

describe('wallClockScheduler', () => {
  it('delivers real time even when every tick runs late and slow', async () => {
    let calls = 0;
    const busy = (): void => {
      const end = performance.now() + 3;
      while (performance.now() < end) {
        /* simulate per-frame work */
      }
    };
    const t0 = performance.now();
    const stop = wallClockScheduler().start(() => {
      calls += 1;
      busy();
    }, 20);
    await new Promise((r) => setTimeout(r, 1000));
    stop();
    const expected = Math.floor((performance.now() - t0) / 20);
    // A bare setInterval loses a frame every ~1.25 s here; the wall clock stays within one or two.
    assert.ok(expected - calls <= 2, `ran ${String(calls)} of ${String(expected)} frames`);
  });
});
