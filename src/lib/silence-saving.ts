/**
 * SILENCE-GENTLE: how much the church saves on silence ("Economie la liniște").
 * Audio sent to the engine is billed whether anybody speaks or not, but holding
 * it back too eagerly makes the translation sound choppy, so the owner chooses.
 */
export const SILENCE_MODES = ['off', 'light', 'normal'] as const;
export type SilenceMode = (typeof SILENCE_MODES)[number];
export const DEFAULT_SILENCE_MODE: SilenceMode = 'light';

export interface SilenceRule {
  /** After this much quiet the microphone is no longer sent; null = always sent (and the sessions are never closed for silence). */
  readonly stopAfterMs: number | null;
  /** The last quiet audio kept meanwhile, and sent first when voice returns, so a soft first word is not cut. */
  readonly bufferMs: number;
}
export const SILENCE_RULES: Readonly<Record<SilenceMode, SilenceRule>> = {
  off: { stopAfterMs: null, bufferMs: 0 },
  light: { stopAfterMs: 10_000, bufferMs: 3_000 },
  normal: { stopAfterMs: 5_000, bufferMs: 2_000 },
};

/** A stored mode, made safe. */
export function silenceMode(value: unknown): SilenceMode {
  return SILENCE_MODES.find((m) => m === value) ?? DEFAULT_SILENCE_MODE;
}
