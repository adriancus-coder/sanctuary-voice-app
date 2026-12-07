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

/** Tracks the current detected source and answers the mute question per target. */
export class SourceLanguageState {
  #source: string | null = null;

  get source(): string | null {
    return this.#source;
  }

  /** Records a (possibly new) detected source language. Returns true if it changed. */
  setSource(code: string): boolean {
    const normalised = baseLanguage(code);
    if (normalised.length === 0) return false;
    if (this.#source !== null && baseLanguage(this.#source) === normalised) return false;
    this.#source = code;
    return true;
  }

  stateFor(target: string): TargetAudioState {
    const muted = this.#source !== null && sameLanguage(this.#source, target);
    return { target, muted, reason: muted ? 'speaker-speaks-this-language' : null };
  }
}
