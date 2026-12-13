/**
 * What the last "Repară întârzierea" did, per phone or language, kept outside
 * the button. A reconnect replaces the phone's connection, so its row (keyed by
 * connection) is removed and a new one mounts, possibly before the answer
 * arrives: every mounted button subscribes, and each new outcome is pushed to
 * all of them.
 */
export const SHOW_MS = 6000;

export interface Outcome {
  readonly text: string;
  readonly isError: boolean;
  readonly atMs: number;
}

export class OutcomeStore {
  readonly #outcomes = new Map<string, Outcome>();
  readonly #subscribers = new Set<() => void>();
  readonly #now: () => number;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  /** The outcome for `key` while it is still on screen; null once it has expired. */
  get(key: string): Outcome | null {
    const o = this.#outcomes.get(key);
    if (o === undefined) return null;
    if (this.#now() - o.atMs >= SHOW_MS) {
      this.#outcomes.delete(key);
      return null;
    }
    return o;
  }

  set(key: string, text: string, isError: boolean): void {
    this.#outcomes.set(key, { text, isError, atMs: this.#now() });
    this.#notify();
  }

  clear(key: string): void {
    if (this.#outcomes.delete(key)) this.#notify();
  }

  /** Calls `onChange` whenever any outcome changes; returns the unsubscribe. */
  subscribe(onChange: () => void): () => void {
    this.#subscribers.add(onChange);
    return () => {
      this.#subscribers.delete(onChange);
    };
  }

  #notify(): void {
    for (const fn of [...this.#subscribers]) fn();
  }
}

export const fixOutcomes = new OutcomeStore();
