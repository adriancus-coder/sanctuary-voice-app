import type { Clock } from './audio.ts';

/**
 * Deterministic clock for tests. Time only moves when `advance()` is called;
 * sleepers are woken in due order. The mock engine and the feeder share one
 * instance, so the lag numbers in tests are exact.
 */
export class FakeClock implements Clock {
  #now = 0;
  #sleepers: { due: number; resolve: () => void }[] = [];

  now(): number {
    return this.#now;
  }

  sleep(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      const sleeper = { due: this.#now + Math.max(0, ms), resolve };
      this.#sleepers.push(sleeper);
      signal?.addEventListener(
        'abort',
        () => {
          const idx = this.#sleepers.indexOf(sleeper);
          if (idx >= 0) {
            this.#sleepers.splice(idx, 1);
            resolve();
          }
        },
        { once: true },
      );
    });
  }

  /** Moves time forward by `ms`, waking sleepers in order and letting their continuations run. */
  async advance(ms: number): Promise<void> {
    const target = this.#now + ms;
    for (;;) {
      this.#sleepers.sort((a, b) => a.due - b.due);
      const next = this.#sleepers[0];
      if (!next || next.due > target) break;
      this.#sleepers.shift();
      this.#now = next.due;
      next.resolve();
      await flushMicrotasks();
    }
    this.#now = target;
    await flushMicrotasks();
  }

  /** Runs until no sleeper is pending (bounded, to avoid hanging a test). */
  async runAll(maxSteps = 100_000): Promise<void> {
    for (let i = 0; i < maxSteps && this.#sleepers.length > 0; i++) {
      this.#sleepers.sort((a, b) => a.due - b.due);
      const next = this.#sleepers.shift();
      if (!next) break;
      this.#now = Math.max(this.#now, next.due);
      next.resolve();
      await flushMicrotasks();
    }
  }

  /**
   * Drives the clock until `promise` settles: fires the next sleeper whenever
   * nothing else can make progress. Throws if the promise never settles and no
   * sleeper is pending (a real hang in the code under test).
   */
  async runUntil<T>(promise: Promise<T>, maxSteps = 100_000): Promise<T> {
    const state = { settled: false };
    const isSettled = (): boolean => state.settled;
    const tracked = promise.then(
      (v) => {
        state.settled = true;
        return v;
      },
      (e: unknown) => {
        state.settled = true;
        throw e;
      },
    );
    for (let i = 0; i < maxSteps; i++) {
      await flushMicrotasks();
      if (isSettled()) return tracked;
      this.#sleepers.sort((a, b) => a.due - b.due);
      const next = this.#sleepers.shift();
      if (!next) {
        await flushMicrotasks();
        if (isSettled()) return tracked;
        throw new Error('FakeClock.runUntil: promise is pending but nothing is scheduled');
      }
      this.#now = Math.max(this.#now, next.due);
      next.resolve();
    }
    throw new Error('FakeClock.runUntil: too many steps');
  }

  get pending(): number {
    return this.#sleepers.length;
  }
}

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 20; i++) await Promise.resolve();
}
