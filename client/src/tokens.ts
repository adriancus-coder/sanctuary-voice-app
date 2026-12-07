/**
 * The handful of token values needed in JavaScript (canvas drawing of the voice
 * bars and level meters, where CSS custom properties cannot reach). Everything
 * else lives in tokens.css; keep these in step with it by hand — they are few.
 */
export const COLOR = {
  accent: '#f5b83d',
  accentStrong: '#e0a62c',
  onAccent: '#15193a',
  darkBg: '#15193a',
  darkTrack: '#2c3368',
  darkOff: '#565c8a',
} as const;

/** Reads a CSS custom property off an element (falling back to :root). */
export function cssVar(name: string, el: Element | null = document.documentElement): string {
  const target = el ?? document.documentElement;
  return getComputedStyle(target).getPropertyValue(name).trim();
}

export function prefersReducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}
