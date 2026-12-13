/**
 * Resolving the strings a listener actually sees. The server owns this so the
 * client never has to assemble fallbacks: it asks for a language and gets one
 * complete bundle, already in that language, with English filling anything the
 * language does not define and a church's reviewed, generated strings on top.
 */
import { BASE_LOCALE, CATALOGS, LANGUAGE_NATIVE_NAME, directionOf, type Strings } from './catalog.ts';

export interface Bundle {
  readonly lang: string;
  readonly dir: 'ltr' | 'rtl';
  readonly strings: Strings;
}

/**
 * The built-in catalog that serves a language, or null when none does: the
 * exact code, else its base language ("pt-br" → "pt", "nn" → "nb"). Chinese
 * is the exception: "zh-tw" / "zh-hant" are written in another script than the
 * built-in Simplified catalog, so they are left to the church's own strings.
 */
export function builtInLocale(lang: string): string | null {
  const code = lang.toLowerCase();
  if (CATALOGS[code] !== undefined) return code;
  const base = code.split('-')[0] ?? code;
  if (base === 'zh') return code === 'zh-cn' || code === 'zh-hans' || code === 'zh-sg' ? 'zh' : null;
  if (base === 'no' || base === 'nn') return 'nb';
  return CATALOGS[base] !== undefined ? base : null;
}

/**
 * Overlay order: English base → the language's own catalog (if any) → the
 * church's strings for it (generated or edited). A language with no catalog and
 * no church strings therefore comes back as English, never Romanian.
 */
export function resolveBundle(lang: string, overrides: Strings = {}): Bundle {
  const base = CATALOGS[BASE_LOCALE] ?? {};
  const builtIn = builtInLocale(lang);
  const locale = builtIn !== null ? (CATALOGS[builtIn] ?? {}) : {};
  return { lang, dir: directionOf(lang), strings: { ...base, ...locale, ...overrides } };
}

/** Fills `{name}` placeholders; an unknown placeholder is left as written. */
export function format(template: string, params: Record<string, string | number> = {}): string {
  return template.replace(/\{(\w+)\}/g, (_match, key: string) => {
    const value = params[key];
    return value === undefined ? `{${key}}` : String(value);
  });
}

/**
 * A language's name in itself, for its own button ("Norsk", "Українська"). The
 * listener languages come from the catalog; any other from the platform's
 * language data, capitalised the way that language capitalises; the code
 * upper-cased is the last resort.
 */
export function nativeName(lang: string): string {
  const base = lang.toLowerCase().split('-')[0] ?? '';
  const known = LANGUAGE_NATIVE_NAME[lang] ?? LANGUAGE_NATIVE_NAME[base];
  if (known !== undefined) return known;
  try {
    const name = new Intl.DisplayNames([base], { type: 'language' }).of(base);
    if (name !== undefined && name.toLowerCase() !== base) return name.charAt(0).toLocaleUpperCase(base) + name.slice(1);
  } catch {
    /* not a language the platform knows */
  }
  return lang.toUpperCase();
}

/** The "Listen to the translation" line in a given language (English fallback). */
export function listenLine(lang: string, overrides: Strings = {}): string {
  return resolveBundle(lang, overrides).strings['choose.listenToTranslation'] ?? '';
}

/** "Choose language" in a given language (English fallback), one part of the choose screen's prompt. */
export function chooseLine(lang: string, overrides: Strings = {}): string {
  return resolveBundle(lang, overrides).strings['choose.prompt'] ?? '';
}

const PLACEHOLDER = /\{(\w+)\}/g;
function placeholders(value: string): Set<string> {
  return new Set([...value.matchAll(PLACEHOLDER)].map((m) => m[1] ?? ''));
}

/**
 * Whether one translated string can stand in for the English one: not empty,
 * the same placeholders, and (where the English splits a label from its hint
 * with " — ") the same split, which the listener app relies on.
 */
export function validString(key: string, value: string): boolean {
  const want = CATALOGS[BASE_LOCALE]?.[key];
  if (want === undefined || value.trim() === '') return false;
  const a = placeholders(want);
  const b = placeholders(value);
  if (a.size !== b.size || [...a].some((p) => !b.has(p))) return false;
  return !want.includes(' — ') || value.includes(' — ');
}

/**
 * Checks a candidate string set against the English base: every base key present,
 * no extra keys, no empty values, and the same placeholders per key. Used by the
 * built-in parity test and when a generated language is created.
 */
export function checkCompleteness(strings: Strings): { ok: boolean; missing: string[]; extra: string[]; mismatchedPlaceholders: string[]; empty: string[] } {
  const base = CATALOGS[BASE_LOCALE] ?? {};
  const baseKeys = Object.keys(base);
  const keys = new Set(Object.keys(strings));
  const missing = baseKeys.filter((k) => !keys.has(k));
  const extra = [...keys].filter((k) => !(k in base));
  const empty = baseKeys.filter((k) => keys.has(k) && (strings[k] ?? '').trim() === '');
  const mismatchedPlaceholders = baseKeys.filter((k) => {
    const want = base[k];
    const got = strings[k];
    if (want === undefined || got === undefined) return false;
    return got.trim() !== '' && !validString(k, got);
  });
  return { ok: missing.length === 0 && extra.length === 0 && empty.length === 0 && mismatchedPlaceholders.length === 0, missing, extra, mismatchedPlaceholders, empty };
}
