/**
 * GEMINI-SAVE: the engine-minutes the live translation uses, as the Consum card,
 * the status card and the status bar word them. Pure, so it runs under
 * `node --test`; the server's side is src/server/live/engine-usage.ts.
 */

/** What the server sends (GET /api/live/usage, and inside GET /api/live/status). */
export interface EngineUsageView {
  readonly today: UsagePart;
  readonly month: UsagePart;
  readonly languages: readonly { readonly language: string; readonly today: number; readonly month: number }[];
  readonly pricePerMinute: number | null;
  readonly warning: { readonly minutes: number; readonly percent: number; readonly reached: boolean } | null;
}
export interface UsagePart {
  readonly minutes: number;
  readonly cost: number | null;
}

/** "42 min · ≈ 1,55 USD"; without a price only the minutes. */
export function usageText(part: UsagePart, lang: string): string {
  const minutes = `${new Intl.NumberFormat(lang).format(part.minutes)} min`;
  if (part.cost === null) return minutes;
  return `${minutes} · ≈ ${new Intl.NumberFormat(lang, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(part.cost)} USD`;
}

/**
 * A positive number as people type it ("0,037" or "0.037"): null for an empty
 * field, undefined for something that is not a positive number.
 */
export function parseAmount(text: string, whole = false): number | null | undefined {
  const clean = text.trim().replace(',', '.');
  if (clean === '') return null;
  if (!(whole ? /^\d+$/ : /^\d+(\.\d+)?$/).test(clean)) return undefined;
  const n = Number(clean);
  return n > 0 ? n : undefined;
}
