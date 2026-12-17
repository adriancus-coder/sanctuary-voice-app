/**
 * The team interface's strings, in Romanian, English or Norwegian. The server
 * resolves one complete bundle (English underneath); this module holds it as a
 * signal so every screen re-renders when the language is switched.
 */
import { signal } from '@preact/signals';

export const TEAM_LANGS = ['ro', 'en', 'nb'] as const;
export type TeamLang = (typeof TEAM_LANGS)[number];

const STORAGE_KEY = 'sv.team.lang';

function initialLang(): TeamLang {
  const saved = localStorage.getItem(STORAGE_KEY);
  if (saved !== null && (TEAM_LANGS as readonly string[]).includes(saved)) return saved as TeamLang;
  const phone = navigator.language.toLowerCase().split('-')[0] ?? '';
  if (phone === 'no' || phone === 'nn') return 'nb';
  return (TEAM_LANGS as readonly string[]).includes(phone) ? (phone as TeamLang) : 'en';
}

export const teamLang = signal<TeamLang>(initialLang());
const strings = signal<Record<string, string> | null>(null);
/** True once a bundle is loaded; screens wait for it so no raw key ever shows. */
export const stringsReady = signal(false);

/** `remember: false` loads a language for this page only (the worship app's panel follows the worship app's language). */
export async function loadTeamStrings(lang: TeamLang = teamLang.value, options: { remember?: boolean } = {}): Promise<void> {
  const res = await fetch(`/api/i18n/team/${lang}`, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`strings → ${String(res.status)}`);
  const bundle = (await res.json()) as { lang: TeamLang; strings: Record<string, string> };
  strings.value = bundle.strings;
  teamLang.value = bundle.lang;
  stringsReady.value = true;
  if (options.remember !== false) localStorage.setItem(STORAGE_KEY, bundle.lang);
  document.documentElement.lang = bundle.lang;
}

export function t(key: string, params: Record<string, string | number> = {}): string {
  const template = strings.value?.[key] ?? '';
  return template.replace(/\{(\w+)\}/g, (_m, name: string) => {
    const value = params[name];
    return value === undefined ? '' : String(value);
  });
}

/** Whether a string exists (used for server error codes that may have no wording). */
export function has(key: string): boolean {
  return strings.value?.[key] !== undefined;
}

/**
 * A counted noun in the right form. Romanian: 1 → one; 0 and 2–19 (and
 * 101–119, …) → few; everything else takes "de" → many. English and Norwegian
 * only tell 1 from the rest.
 */
export function tCount(noun: string, n: number): string {
  let form: 'one' | 'few' | 'many';
  if (n === 1) form = 'one';
  else if (teamLang.value !== 'ro') form = 'few';
  else {
    const tail = n % 100;
    form = n === 0 || (tail >= 1 && tail <= 19) ? 'few' : 'many';
  }
  return t(`count.${noun}.${form}`, { n });
}

/** How long the service has been running, as the screens say it ("12 minutes"). */
export function durationText(startedAtMs: number | null, now: number): string {
  const minutes = startedAtMs === null ? 0 : Math.floor(Math.max(0, now - startedAtMs) / 60_000);
  return minutes < 1 ? t('duration.underMinute') : tCount('minutes', minutes);
}

/** Milliseconds as seconds with one decimal, in the interface's number format ("2,4"). */
export function secondsText(ms: number): string {
  return new Intl.NumberFormat(teamLang.value, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(ms / 1000);
}

/** A language's name in the team's language ("norvegiană", "Russian"). */
export function languageInTeamLang(code: string): string {
  const base = code.toLowerCase().split('-')[0] ?? code;
  try {
    // Bokmål is simply "Norwegian" in everyday use.
    const name = new Intl.DisplayNames([teamLang.value], { type: 'language' }).of(base === 'nb' ? 'no' : base);
    if (name !== undefined && name !== base) return name;
  } catch {
    /* unknown code */
  }
  return code;
}

export function timeText(ms: number): string {
  return new Intl.DateTimeFormat(teamLang.value, { hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date(ms));
}
/** A clock time without seconds ("23:38"), for "valid until". */
export function clockText(ms: number): string {
  return new Intl.DateTimeFormat(teamLang.value, { hour: '2-digit', minute: '2-digit' }).format(new Date(ms));
}
export function dateText(iso: string): string {
  return new Intl.DateTimeFormat(teamLang.value, { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(iso));
}
export function dateTimeText(iso: string): string {
  return new Intl.DateTimeFormat(teamLang.value, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
}
