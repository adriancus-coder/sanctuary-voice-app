/**
 * Keeps the listeners' audio at real time.
 *
 * Every language track gets one frame per pump call, so the pump has to run at
 * exactly 1000 / frameMs calls per second. A bare `setInterval(fn, 20)` does not:
 * Node re-arms the timer after each run, so every tick is late by the callback's
 * own time plus any event-loop delay, and the lost time is never made up
 * (measured: ~1.6% slow with 3 ms of work per tick, worse under load). The
 * tracks then carry less than real time, the phone's jitter buffer runs dry,
 * and WebRTC fills the gaps with concealment: the last syllables repeat, then
 * turn into noise.
 *
 * `wallClockScheduler` counts frames against the wall clock instead and runs as
 * many pumps as are due on each tick. After a stall longer than `maxBurst`
 * frames it does not try to replay the whole gap in one burst; it resyncs and
 * carries on from now.
 */
import type { PumpScheduler } from './registry.ts';

/** At most this many frames are caught up in one tick (200 ms at 20 ms frames). */
export const MAX_BURST_FRAMES = 10;

/**
 * How many frames to run now. `elapsedMs` is the time since the schedule's
 * origin, `done` the frames already run since then. `resync` is true when the
 * backlog was larger than `maxBurst`: the caller should move its origin so that
 * `done + frames` frames are due exactly now.
 */
export function framesDue(elapsedMs: number, frameMs: number, done: number, maxBurst: number = MAX_BURST_FRAMES): { frames: number; resync: boolean } {
  const due = Math.floor(elapsedMs / frameMs) - done;
  if (due <= 0) return { frames: 0, resync: false };
  if (due > maxBurst) return { frames: maxBurst, resync: true };
  return { frames: due, resync: false };
}

export function wallClockScheduler(now: () => number = () => performance.now()): PumpScheduler {
  return {
    start(fn, ms) {
      let origin = now();
      let done = 0;
      const timer = setInterval(() => {
        const { frames, resync } = framesDue(now() - origin, ms, done);
        for (let i = 0; i < frames; i++) fn();
        done += frames;
        if (resync) origin = now() - done * ms;
      }, ms / 2);
      timer.unref();
      return () => {
        clearInterval(timer);
      };
    },
  };
}
