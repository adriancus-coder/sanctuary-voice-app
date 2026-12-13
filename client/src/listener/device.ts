/**
 * Everything a listener's phone remembers between visits: its short device code,
 * an optional name, the chosen language, the chosen voice and whether it listens with text and with
 * song voice. Listeners never have an account, so this is the only identity — it
 * lives in localStorage, scoped per church slug so one phone can visit several.
 */
import { normaliseVoice } from '../../../src/lib/voices.ts';

export interface DevicePrefs {
  code: string | null;
  name: string | null;
  language: string | null;
  /** The preset voice for the translation; null = the speaker's own voice (the default). */
  voice: string | null;
  text: boolean;
  songVoice: boolean;
  /** Reading text size, in steps around the default. */
  textSize: number;
}

const DEFAULTS: DevicePrefs = { code: null, name: null, language: null, voice: null, text: false, songVoice: true, textSize: 0 };

function key(slug: string): string {
  return `sv.listener.${slug}`;
}

export function loadPrefs(slug: string): DevicePrefs {
  try {
    const raw = localStorage.getItem(key(slug));
    if (raw === null) return { ...DEFAULTS };
    const parsed = JSON.parse(raw) as Partial<DevicePrefs>;
    return {
      code: typeof parsed.code === 'string' ? parsed.code : null,
      name: typeof parsed.name === 'string' ? parsed.name : null,
      language: typeof parsed.language === 'string' ? parsed.language : null,
      voice: normaliseVoice(parsed.voice),
      text: parsed.text === true,
      songVoice: parsed.songVoice !== false,
      textSize: typeof parsed.textSize === 'number' && Number.isFinite(parsed.textSize) ? Math.max(-2, Math.min(4, Math.round(parsed.textSize))) : 0,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

export function savePrefs(slug: string, prefs: DevicePrefs): void {
  try {
    localStorage.setItem(key(slug), JSON.stringify(prefs));
  } catch {
    /* private mode or full storage: the visit still works, it just will not be remembered */
  }
}

/**
 * "Am căștile puse", tapped in a browser. Kept in sessionStorage: it lasts for
 * this tab (a reload does not ask again), and a new visit asks again.
 */
function headphonesKey(slug: string): string {
  return `sv.listener.${slug}.headphones`;
}
export function headphonesConfirmedHere(slug: string): boolean {
  try {
    return sessionStorage.getItem(headphonesKey(slug)) === '1';
  } catch {
    return false;
  }
}
export function rememberHeadphones(slug: string): void {
  try {
    sessionStorage.setItem(headphonesKey(slug), '1');
  } catch {
    /* private mode: the confirmation holds for this page only */
  }
}

/** The phone's own language as a short code (e.g. "ro" from "ro-RO"), for first-visit preselection. */
const LAST_CHURCH = 'sv:last-church';
/** The church this phone opened last, so the installed app opens there again. */
export function lastChurch(): string | null {
  try {
    return localStorage.getItem(LAST_CHURCH);
  } catch {
    return null;
  }
}
export function rememberChurch(slug: string | null): void {
  try {
    if (slug === null) localStorage.removeItem(LAST_CHURCH);
    else localStorage.setItem(LAST_CHURCH, slug);
  } catch {
    /* private mode: nothing to remember */
  }
}

export function phoneLanguage(): string {
  const tag = (typeof navigator !== 'undefined' ? navigator.language : '') || 'en';
  return tag.toLowerCase().split('-')[0] ?? 'en';
}
