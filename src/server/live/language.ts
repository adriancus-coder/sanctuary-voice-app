/**
 * Language identity and the same-language rule.
 *
 * The engine test established that telling the engine not to echo the target
 * language does NOT reliably silence a target equal to the spoken language, so
 * the app does it: while the detected source equals a target, that target's
 * translated audio is muted and its listeners are told the speaker is already
 * speaking their language (and shown the source text instead of a translation).
 *
 * Detection can switch mid-service (Romanian ↔ Norwegian), so this is a small
 * live state, not a one-time decision. Codes arrive in many shapes
 * (`ro`, `ro-RO`, `nb-NO`, `no`); `baseLanguage` normalises them, treating
 * Norwegian's `no`/`nb`/`nn` as one language.
 */
export function baseLanguage(code: string): string {
  const primary = code.trim().toLowerCase().split(/[-_]/)[0] ?? '';
  if (primary === 'no' || primary === 'nn') return 'nb'; // Norwegian variants → nb
  return primary;
}

export function sameLanguage(a: string, b: string): boolean {
  const ba = baseLanguage(a);
  return ba.length > 0 && ba === baseLanguage(b);
}

export interface TargetAudioState {
  readonly target: string;
  readonly muted: boolean;
  /** Why it is muted, for the listener-facing message, or null when active. */
  readonly reason: 'speaker-speaks-this-language' | null;
}

/** How long a language outside the church's speaker languages must keep being detected before it counts. */
export const DEFAULT_UNEXPECTED_CONFIRM_MS = 3000;

export interface SourceLanguageOptions {
  /**
   * The languages the church says its speakers use (audit H10), the usual one
   * first. Before anything is detected the first counts as the source, so its
   * listeners hear "the speaker speaks your language" from the first moment.
   * A detected language in this list is taken at once; one outside it only
   * after it has been reported for `unexpectedConfirmMs` without a listed
   * language in between, so a single misheard phrase does not flip the mutes,
   * while a guest preacher in another language is still followed.
   */
  readonly expected?: readonly string[];
  readonly unexpectedConfirmMs?: number;
}

/** Tracks the current source language and answers the mute question per target. */
export class SourceLanguageState {
  #source: string | null = null;
  /** True once the engine has reported a language (not only the church's default). */
  #detected = false;
  #expected: readonly string[] = [];
  readonly #confirmMs: number;
  #pending: { code: string; since: number } | null = null;

  constructor(options: SourceLanguageOptions = {}) {
    this.#confirmMs = options.unexpectedConfirmMs ?? DEFAULT_UNEXPECTED_CONFIRM_MS;
    this.setExpected(options.expected ?? []);
  }

  get source(): string | null {
    return this.#source;
  }

  /**
   * Sets the church's speaker languages. Until a language is detected, the
   * source follows the first of them. Returns true if the source changed.
   */
  setExpected(codes: readonly string[]): boolean {
    this.#expected = codes.filter((c) => baseLanguage(c).length > 0);
    this.#pending = null;
    if (this.#detected) return false;
    const seed = this.#expected[0] ?? null;
    if (seed === this.#source || (seed !== null && this.#source !== null && sameLanguage(seed, this.#source))) return false;
    this.#source = seed;
    return true;
  }

  #isExpected(code: string): boolean {
    return this.#expected.length === 0 || this.#expected.some((e) => sameLanguage(e, code));
  }

  /** Records a detected source language at `nowMs`. Returns true if the source changed. */
  setSource(code: string, nowMs = 0): boolean {
    const normalised = baseLanguage(code);
    if (normalised.length === 0) return false;
    if (!this.#isExpected(code)) {
      if (this.#pending === null || !sameLanguage(this.#pending.code, code)) this.#pending = { code, since: nowMs };
      if (nowMs - this.#pending.since < this.#confirmMs) return false;
    } else {
      this.#pending = null;
    }
    this.#detected = true;
    if (this.#source !== null && baseLanguage(this.#source) === normalised) return false;
    this.#source = code;
    return true;
  }

  stateFor(target: string): TargetAudioState {
    const muted = this.#source !== null && sameLanguage(this.#source, target);
    return { target, muted, reason: muted ? 'speaker-speaks-this-language' : null };
  }
}
