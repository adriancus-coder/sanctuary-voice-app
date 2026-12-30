/**
 * The listener app's calls to the server: the church and its event languages, a
 * resolved string bundle in the chosen language, and the exchange of a language
 * for a LiveKit token + device code. All public (no account).
 */
import type { Program } from '../../../src/lib/program.ts';

export interface EventLanguage {
  readonly code: string;
  readonly nativeName: string;
  readonly listenLine: string;
  /** "Choose language" in this language: the choose screen's prompt is built from these (absent from an older server). */
  readonly chooseLine?: string;
  readonly dir: 'ltr' | 'rtl';
}
export interface ChurchInfo {
  readonly church: { readonly slug: string; readonly name: string };
  readonly languages: readonly EventLanguage[];
  readonly interfaceLocales: readonly string[];
  /** Where the Android app can be downloaded, when the team has published one. */
  readonly androidApkUrl?: string | null;
  /** The church asks for headphones; only the installed app can act on it. */
  readonly requireHeadphones?: boolean;
  /** "Arată steaguri la limbi": false shows the language code instead (absent from an older server: flags are shown). */
  readonly showFlags?: boolean;
  /** The team allows the mixer's own sound at songs (absent from an older server: not allowed). */
  readonly songOriginal?: boolean;
  /** NEXT-PROGRAM: the church's coming programs, the soonest first (absent from an older server). */
  readonly programs?: readonly Program[];
  /** NEXT-START-NOTICE: the server's key for notifications (absent from an older server: none are offered). */
  readonly pushKey?: string;
  /** DEMO-CHURCH: the church's demo has ended (absent otherwise). */
  readonly demoEnded?: boolean;
  /** DEMO-CHURCH: today's live translation time of the demo is spent (absent otherwise). */
  readonly liveLimitReached?: boolean;
}
export interface Bundle {
  readonly lang: string;
  readonly dir: 'ltr' | 'rtl';
  readonly strings: Record<string, string>;
  /** English stands in while the server translates this language's strings; ask again. */
  readonly pending?: boolean;
}
export interface ListenGrant {
  readonly church: { readonly slug: string; readonly name: string };
  readonly deviceCode: string;
  readonly language: string;
  readonly livekit: { readonly url: string; readonly token: string; readonly room: string; readonly track: string };
  readonly realtimePath: string;
}

/** A call the server answered with a failure; `status` says which kind. */
export class HttpError extends Error {
  readonly status: number;
  constructor(what: string, status: number) {
    super(`${what} → ${String(status)}`);
    this.status = status;
  }
}

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new HttpError(url, res.status);
  return (await res.json()) as T;
}

export function fetchChurch(slug: string): Promise<ChurchInfo> {
  return getJson<ChurchInfo>(`/api/churches/${encodeURIComponent(slug)}`);
}

export function fetchBundle(lang: string, slug: string): Promise<Bundle> {
  return getJson<Bundle>(`/api/i18n/${encodeURIComponent(lang)}?church=${encodeURIComponent(slug)}`);
}

export async function requestListen(slug: string, language: string, deviceCode: string | null): Promise<ListenGrant> {
  const res = await fetch(`/api/churches/${encodeURIComponent(slug)}/listen`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ language, ...(deviceCode !== null ? { deviceCode } : {}) }),
  });
  if (!res.ok) throw new HttpError('listen', res.status);
  return (await res.json()) as ListenGrant;
}
