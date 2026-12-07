/**
 * The listener app's reactive state, as signals. One place so screens read the
 * same values and the orchestrator (ListenerApp) is the only writer.
 */
import { signal } from '@preact/signals';
import type { ChurchInfo } from './api.ts';
import type { ServiceSnapshot } from './realtime.ts';

export type Phase = 'loading' | 'choose' | 'live' | 'error';

export interface SongView {
  readonly title: string;
  readonly section: string;
  readonly text: string;
  readonly nextLabel: string | null;
}
export interface SignalBanner {
  readonly id: string;
  readonly text: string;
}

export const phase = signal<Phase>('loading');
export const errorMessage = signal<string | null>(null);
export const church = signal<ChurchInfo | null>(null);
export const language = signal<string | null>(null);
export const deviceCode = signal<string | null>(null);

export const service = signal<ServiceSnapshot | null>(null);
export const connected = signal(false);
export const weakConnection = signal(false);
export const lowBandwidth = signal(false);

export const playing = signal(false);
/** The listener asked to hear audio (tapped play) but it has not started yet → show the big tap button. */
export const awaitingTap = signal(false);

export const showText = signal(false);
export const songVoice = signal(true);
export const transcript = signal<string>('');
export const sourceText = signal<string>('');
export const song = signal<SongView | null>(null);

export const banner = signal<SignalBanner | null>(null);
/** A message from the team: typed text already in this language, or a built-in one worded from the bundle. */
export interface TeamMessage {
  readonly text: string | null;
  readonly preset: string | null;
}
export const operatorMessage = signal<TeamMessage | null>(null);
export const problemSent = signal(false);

/** The per-language state for the language this phone is listening to. */
export function currentLanguageState(): { active: boolean; muted: boolean } | null {
  const snap = service.value;
  const lang = language.value;
  if (!snap || lang === null) return null;
  const found = snap.languages.find((l) => l.language === lang);
  return found ? { active: found.active, muted: found.muted } : null;
}
