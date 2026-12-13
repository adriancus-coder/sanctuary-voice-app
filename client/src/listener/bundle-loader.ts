/**
 * Loads the interface strings for the language the listener follows, and keeps
 * the screen readable while it does:
 *
 *   - what is on screen stays until the new language's strings have arrived,
 *     then everything swaps at once (no half-translated screen);
 *   - if the request fails, the screen keeps its current language and the
 *     loader tries again by itself, with growing waits;
 *   - if the server answers `pending` (it is still translating a language the
 *     app does not ship), the English it sent is shown and the loader asks again
 *     until the real strings come back;
 *   - a newer choice wins: an answer for a language the listener has already
 *     left is thrown away.
 */
import type { Bundle } from './api.ts';

/** Waits before asking again: 2 s, 4 s, 8 s … at most 30 s. */
export function bundleRetryDelay(attempt: number): number {
  return Math.min(2000 * 2 ** attempt, 30_000);
}

/** After this many tries for one language the loader stops (about a quarter of an hour). */
export const BUNDLE_MAX_ATTEMPTS = 35;

export interface BundleLoaderDeps {
  readonly fetch: (lang: string) => Promise<Bundle>;
  readonly apply: (bundle: Bundle) => void;
  readonly setTimer?: (fn: () => void, ms: number) => unknown;
  readonly clearTimer?: (handle: unknown) => void;
}

export class BundleLoader {
  readonly #d: BundleLoaderDeps;
  #wanted: string | null = null;
  #generation = 0;
  #timer: unknown = null;

  constructor(deps: BundleLoaderDeps) {
    this.#d = deps;
  }

  /** The language whose strings are wanted now. */
  get wanted(): string | null {
    return this.#wanted;
  }

  /**
   * Switches the interface to `lang`. Resolves once a first answer was applied
   * (true) or the first attempt failed (false); retries go on in the background.
   */
  load(lang: string): Promise<boolean> {
    this.#cancelTimer();
    this.#wanted = lang;
    this.#generation += 1;
    return this.#attempt(lang, this.#generation, 0);
  }

  /** Stops any retry still scheduled. */
  stop(): void {
    this.#cancelTimer();
    this.#generation += 1;
    this.#wanted = null;
  }

  async #attempt(lang: string, generation: number, attempt: number): Promise<boolean> {
    let bundle: Bundle;
    try {
      bundle = await this.#d.fetch(lang);
    } catch {
      if (generation === this.#generation) this.#retry(lang, generation, attempt);
      return false;
    }
    if (generation !== this.#generation) return false;
    this.#d.apply(bundle);
    if (bundle.pending === true) this.#retry(lang, generation, attempt);
    return true;
  }

  #retry(lang: string, generation: number, attempt: number): void {
    if (attempt + 1 >= BUNDLE_MAX_ATTEMPTS) return;
    const set = this.#d.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
    this.#timer = set(() => {
      this.#timer = null;
      if (generation === this.#generation) void this.#attempt(lang, generation, attempt + 1);
    }, bundleRetryDelay(attempt));
  }

  #cancelTimer(): void {
    if (this.#timer === null) return;
    const clear =
      this.#d.clearTimer ??
      ((h: unknown) => {
        clearTimeout(h as ReturnType<typeof setTimeout>);
      });
    clear(this.#timer);
    this.#timer = null;
  }
}
