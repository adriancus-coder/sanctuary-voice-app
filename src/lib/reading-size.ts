/**
 * The listener's reading text size: a few fixed steps around a default,
 * chosen with "smaller" / "larger" and remembered on the phone.
 *
 * The default is set to be read at arm's length on a phone; the largest step
 * still fits about fifteen letters on a line of a 320 px wide screen, so
 * ordinary words wrap whole.
 */

/** The sizes, smallest first, in rem. */
export const READING_SIZES_REM: readonly number[] = [1.25, 1.4375, 1.625, 1.8125, 2, 2.25, 2.5];
/** Where the default sits in the list; steps are counted from it. */
const DEFAULT_INDEX = 2;

export const READING_STEP_MIN = -DEFAULT_INDEX;
export const READING_STEP_MAX = READING_SIZES_REM.length - 1 - DEFAULT_INDEX;

/** A stored or computed step, brought to a whole step inside the range; anything unusable is the default. */
export function clampReadingStep(step: unknown): number {
  if (typeof step !== 'number' || !Number.isFinite(step)) return 0;
  return Math.max(READING_STEP_MIN, Math.min(READING_STEP_MAX, Math.round(step)));
}

/** The font size of a step, in rem. */
export function readingSizeRem(step: number): number {
  return READING_SIZES_REM[clampReadingStep(step) + DEFAULT_INDEX] ?? 1.625;
}

/**
 * From this step up a line holds only two or three words, so words are
 * hyphenated more readily (from nine letters, not twelve) instead of leaving
 * half-empty lines.
 */
export function readingHyphenates(step: number): boolean {
  return readingSizeRem(step) >= 2;
}
