/**
 * Retry timing for the operator's microphone: wait 1 s, 2 s, 4 s … up to 30 s
 * between attempts, with ±20 % jitter so several team phones that lost the
 * same Wi-Fi do not all knock at the same moment. Only one attempt is ever
 * pending; scheduling again replaces it.
 */
export interface BackoffOptions {
  readonly baseMs?: number;
  readonly maxMs?: number;
  readonly jitter?: number;
  readonly random?: () => number;
  readonly setTimer?: (run: () => void, ms: number) => unknown;
  readonly clearTimer?: (handle: unknown) => void;
}

export function backoffDelayMs(attempt: number, baseMs: number, maxMs: number, jitter: number, random: () => number): number {
  const plain = Math.min(maxMs, baseMs * 2 ** Math.max(0, attempt - 1));
  return Math.round(plain * (1 - jitter + 2 * jitter * random()));
}

export class Backoff {
  readonly #baseMs: number;
  readonly #maxMs: number;
  readonly #jitter: number;
  readonly #random: () => number;
  readonly #setTimer: (run: () => void, ms: number) => unknown;
  readonly #clearTimer: (handle: unknown) => void;
  #attempts = 0;
  #timer: unknown = null;

  constructor(options: BackoffOptions = {}) {
    this.#baseMs = options.baseMs ?? 1000;
    this.#maxMs = options.maxMs ?? 30_000;
    this.#jitter = options.jitter ?? 0.2;
    this.#random = options.random ?? Math.random;
    this.#setTimer = options.setTimer ?? ((run, ms) => setTimeout(run, ms));
    this.#clearTimer = options.clearTimer ?? ((handle) => {
      clearTimeout(handle as ReturnType<typeof setTimeout>);
    });
  }

  /** Failed attempts since the last success. */
  get attempts(): number {
    return this.#attempts;
  }

  get pending(): boolean {
    return this.#timer !== null;
  }

  /** Counts one more failure and runs `task` after the matching wait; returns that wait in ms. */
  schedule(task: () => void): number {
    this.cancel();
    this.#attempts++;
    const ms = backoffDelayMs(this.#attempts, this.#baseMs, this.#maxMs, this.#jitter, this.#random);
    this.#timer = this.#setTimer(() => {
      this.#timer = null;
      task();
    }, ms);
    return ms;
  }

  /** Drops the pending attempt, keeping the count (a manual retry is still a retry). */
  cancel(): void {
    if (this.#timer !== null) this.#clearTimer(this.#timer);
    this.#timer = null;
  }

  /** It worked (or is no longer wanted): drop the pending attempt and start the count over. */
  reset(): void {
    this.cancel();
    this.#attempts = 0;
  }
}
