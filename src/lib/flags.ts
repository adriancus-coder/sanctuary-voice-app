/**
 * Which small flag stands beside a language. One mapping, from language code
 * to the flag's id (an ISO country code), used by the listener, the line-out
 * and the team screens alike.
 *
 * A flag is decoration: the language's own name is always the label. A language
 * is not a country, so a language gets a flag only where one country is the
 * obvious picture for it. Where that is not so (Arabic and Persian are spoken
 * across many countries, and some listeners left the one whose flag it would
 * be), `flagFor` answers null and the screen shows a neutral badge with the
 * code instead.
 */

/** Every flag the app can draw. `Flag.tsx` must hold a drawing for each. */
export const FLAG_IDS = [
  'ro', 'no', 'gb', 'us', 'ru', 'es', 'pt', 'br', 'fr', 'de', 'it', 'nl', 'se', 'dk', 'fi', 'is', 'pl', 'ua', 'hu', 'cz', 'sk', 'bg', 'gr',
  'tr', 'cn', 'kr', 'jp', 'ee', 'lv', 'lt', 'rs', 'hr', 'am', 'ge', 'il', 'vn', 'th', 'id', 'in',
] as const;
export type FlagId = (typeof FLAG_IDS)[number];

/** Language (ISO 639) to flag. A language missing here has no sensible flag. */
const BY_LANGUAGE: Readonly<Record<string, FlagId>> = {
  ro: 'ro',
  nb: 'no',
  nn: 'no',
  no: 'no',
  en: 'gb',
  ru: 'ru',
  es: 'es',
  pt: 'pt',
  fr: 'fr',
  de: 'de',
  it: 'it',
  nl: 'nl',
  sv: 'se',
  da: 'dk',
  fi: 'fi',
  is: 'is',
  pl: 'pl',
  uk: 'ua',
  hu: 'hu',
  cs: 'cz',
  sk: 'sk',
  bg: 'bg',
  el: 'gr',
  tr: 'tr',
  zh: 'cn',
  ko: 'kr',
  ja: 'jp',
  et: 'ee',
  lv: 'lv',
  lt: 'lt',
  sr: 'rs',
  hr: 'hr',
  hy: 'am',
  ka: 'ge',
  he: 'il',
  vi: 'vn',
  th: 'th',
  id: 'id',
  hi: 'in',
};

/**
 * A code with a region where the region changes the picture ("pt-BR" is
 * Brazil's Portuguese). Any other region keeps the language's own flag.
 */
const BY_REGION: Readonly<Record<string, FlagId | null>> = {
  'pt-br': 'br',
  'en-us': 'us',
  // Traditional Chinese: Taiwan, Hong Kong and others; no one flag.
  'zh-tw': null,
  'zh-hk': null,
  'zh-hant': null,
};

/** The flag for a language code ("nb", "pt-BR"), or null when it has none. */
export function flagFor(code: string): FlagId | null {
  const clean = code.trim().toLowerCase().replace(/_/g, '-');
  if (clean === '') return null;
  if (Object.hasOwn(BY_REGION, clean)) return BY_REGION[clean] ?? null;
  const base = clean.split('-')[0] ?? clean;
  return Object.hasOwn(BY_LANGUAGE, base) ? (BY_LANGUAGE[base] ?? null) : null;
}

/** What the neutral badge shows for a language with no flag: its code, in capitals. */
export function flagBadge(code: string): string {
  return (code.trim().split(/[-_]/)[0] ?? '').toUpperCase();
}
