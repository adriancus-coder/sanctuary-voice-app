/**
 * Which alerts the operator's status bar shows (inspection step 8), worked out
 * from what the page already knows. Kept free of the interface strings and the
 * browser so it can be tested on its own; StatusBar.tsx words and draws them.
 */
import type { ServiceSnapshot } from '../listener/realtime.ts';

/** Speakers pause; only this long without any sound on this device's microphone is worth an alert. */
export const MIC_SILENT_MS = 20_000;

/** Where each alert leads: the card that deals with it. */
export const CARD_IDS = { mic: 'tm-card-mic', languages: 'tm-card-languages', listeners: 'tm-card-listeners', songs: 'tm-card-songs', credits: 'tm-credits' } as const;

export type AlertTone = 'problem' | 'warning';
export type AlertKind = 'link' | 'credits' | 'micNotSending' | 'micSilent' | 'langDown' | 'langWaiting' | 'songsQuota' | 'usage' | 'phones';
export interface StatusAlert {
  readonly kind: AlertKind;
  readonly tone: AlertTone;
  /** Language codes, for the two language alerts. */
  readonly languages: readonly string[];
  /** Phones with a problem, for the phones alert. */
  readonly count: number;
  /** The month's engine-minutes, for the usage alert. */
  readonly usage?: { readonly percent: number; readonly minutes: number };
  /** Until about when (ms), for the song-lyrics alert. */
  readonly until: number | null;
  /** The id of the card that deals with it; null when there is nothing to open. */
  readonly target: string | null;
}

export interface AlertInput {
  readonly linkLost: boolean;
  readonly service: ServiceSnapshot;
  /** Listeners whose row shows a problem. */
  readonly troubled: number;
  /** This device's microphone: is it sent, and has it been silent too long. */
  readonly micSending: 'idle' | 'connecting' | 'sending' | 'failed';
  readonly micSilent: boolean;
  /**
   * While the worship app is connected and the Google key's daily limit is
   * spent, song lyrics cannot be translated: until about when (ms). Null otherwise.
   */
  readonly songsSpentUntil?: number | null;
  /** GEMINI-SAVE: the owner's monthly minutes and how much of them is used; null = no warning asked for. */
  readonly usageWarning?: { readonly percent: number; readonly minutes: number; readonly reached: boolean } | null;
}

/** The alerts to show, most urgent first. */
export function statusAlerts(input: AlertInput): StatusAlert[] {
  const alerts: StatusAlert[] = [];
  const base = { languages: [] as readonly string[], count: 0, until: null };
  if (input.linkLost) alerts.push({ ...base, kind: 'link', tone: 'problem', target: null });

  // Google's credit ran out: one alert for it, not one more for every language it stopped.
  const halted = input.service.halted === true;
  if (halted) alerts.push({ ...base, kind: 'credits', tone: 'problem', target: CARD_IDS.credits });

  if (input.micSending === 'idle' || input.micSending === 'failed') {
    alerts.push({ ...base, kind: 'micNotSending', tone: input.micSending === 'failed' ? 'problem' : 'warning', target: CARD_IDS.mic });
  } else if (input.micSending === 'sending' && input.micSilent) {
    alerts.push({ ...base, kind: 'micSilent', tone: 'problem', target: CARD_IDS.mic });
  }

  // The same rules as the languages card: not starting, or reconnecting for a while without success.
  const states = input.service.languages;
  const down = [...new Set(states.filter((s) => (!s.active && !halted && (s.startFailures ?? 0) > 0) || (s.active && !s.connected && s.reconnectFailing === true)).map((s) => s.language))];
  if (down.length > 0) alerts.push({ ...base, kind: 'langDown', tone: 'problem', languages: down, target: CARD_IDS.languages });
  const waiting = [...new Set(states.filter((s) => s.capped === true && !down.includes(s.language)).map((s) => s.language))];
  if (waiting.length > 0) alerts.push({ ...base, kind: 'langWaiting', tone: 'warning', languages: waiting, target: CARD_IDS.languages });

  const spentUntil = input.songsSpentUntil ?? null;
  if (spentUntil !== null) alerts.push({ ...base, kind: 'songsQuota', tone: 'warning', until: spentUntil, target: CARD_IDS.songs });

  const usage = input.usageWarning ?? null;
  if (usage?.reached === true) alerts.push({ ...base, kind: 'usage', tone: 'warning', usage: { percent: usage.percent, minutes: usage.minutes }, target: null });

  if (input.troubled > 0) alerts.push({ ...base, kind: 'phones', tone: 'warning', count: input.troubled, target: CARD_IDS.listeners });
  return alerts;
}
