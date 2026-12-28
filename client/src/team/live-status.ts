/**
 * LIVE-STATUS: what the operator's status card says, as pure functions, so the
 * rules run under `node --test` without a browser. The card itself is
 * LiveStatusCard.tsx; the server's side is src/server/routes/live-status.ts and
 * src/server/live/event-log.ts.
 *
 * Every row has a tone (green / amber / red / grey) AND words: the colour is
 * never the only way the state is told. Strings come through `tr`, the team
 * app's `t` (tests pass the catalog itself).
 */
import type { SilenceMode } from '../../../src/lib/silence-saving.ts';
import { voiceLabelKey } from '../../../src/lib/voices.ts';
import { usageText, type EngineUsageView } from './usage.ts';
import type { ListenerInfo } from '../listener/realtime.ts';

export type Tr = (key: string, params?: Record<string, string | number>) => string;
export type Tone = 'ok' | 'warn' | 'bad' | 'idle';

// ── What the server sends (GET /api/live/status) ──────────────────────────
export type StreamState = 'starting' | 'running' | 'reconnecting' | 'waiting' | 'stopped' | 'error';
export interface StreamDiagnostics {
  readonly key: string;
  readonly language: string;
  readonly voice: string | null;
  readonly consumers: number;
  readonly state: StreamState;
  readonly problem: { readonly code: string; readonly detail: string | null; readonly atMs: number } | null;
  readonly latencyMs: number | null;
  readonly lastOutputAgoMs: number | null;
  readonly lagMs: number;
  readonly reconnects: number;
  readonly muted: boolean;
}
export interface LiveEventView {
  readonly id: number;
  readonly atMs: number;
  readonly lang: string | null;
  readonly kind: string;
  readonly code: string | null;
  readonly detail: string | null;
  readonly ms: number | null;
}
export type SongTextState = 'ready' | 'cache' | 'waiting' | 'quota' | 'none';
export interface LiveStatusView {
  readonly nowMs: number;
  readonly running: boolean;
  readonly streams: readonly StreamDiagnostics[];
  readonly events: readonly LiveEventView[];
  readonly songs: {
    readonly online: boolean;
    readonly current: { readonly title: string; readonly label: string; readonly state?: SongTextState } | null;
    readonly songOriginal: boolean;
    readonly quotaSpentUntil: string | null;
  };
  readonly demo: { readonly limitMinutes: number | null; readonly usedMinutes: number; readonly limitReached: boolean; readonly ended: boolean } | null;
  /** Engine-minutes used (absent from an older server). */
  readonly usage?: EngineUsageView;
  /** "Economie la liniște": the mode, and whether the microphone is being sent now; null while stopped (absent from an older server). */
  readonly silence?: { readonly mode: SilenceMode; readonly open: boolean | null };
}

// ── One row ───────────────────────────────────────────────────────────────
export interface Row {
  readonly tone: Tone;
  /** The state in words, short (the collapsed card). */
  readonly summary: string;
  /** More, for the expanded card. */
  readonly details: readonly string[];
}

/** The worst of several tones (red over amber over green over grey). */
export function worst(tones: readonly Tone[]): Tone {
  for (const t of ['bad', 'warn', 'ok'] as const) if (tones.includes(t)) return t;
  return 'idle';
}

/** "EN": how a stream is named in rows and the timeline ("EN/Charon" in events from when a language could have two). */
export function streamLabel(key: string): string {
  const [lang, voice] = key.split('_');
  const code = (lang ?? key).toUpperCase();
  return voice !== undefined && voice !== '' ? `${code}/${voice}` : code;
}

function seconds(ms: number): string {
  const s = ms / 1000;
  return s < 10 ? s.toFixed(1).replace(/\.0$/, '') : String(Math.round(s));
}

/** A problem code in plain words: a WebSocket close code, or one of event-log.ts' codes. */
export function reasonText(code: string | null, tr: Tr): string {
  if (code === null || code === '') return tr('ls.reason.unknown');
  if (/^\d{4}$/.test(code)) return tr('ls.reason.closed', { code });
  const known = ['invalid_key', 'quota', 'permission', 'timeout', 'network', 'capped', 'unknown', 'credits', 'model', 'unavailable', 'livekit'];
  return known.includes(code) ? tr(`ls.reason.${code}`) : tr('ls.reason.other', { code });
}

/** Google's own words, without the wrapping our server and the SDK put around them; at most 120 characters. */
export function plainDetail(detail: string | null): string | null {
  if (detail === null) return null;
  const text = detail
    .replace(/^(restart failed|attempt \d+): /, '')
    .replace(/^live connection (closed|failed) before setup completed( \(code \d+\))?: /i, '')
    .replace(/^closed by server \(\d+ (.*)\)$/, '$1')
    .trim();
  if (text === '' || text === 'no reason') return null;
  return text.length > 120 ? `${text.slice(0, 119)}…` : text;
}

/** The reason in plain words; when the code alone does not explain it, the original message follows. */
export function reasonWithDetail(code: string | null, detail: string | null, tr: Tr): string {
  const reason = reasonText(code, tr);
  const explained = code !== null && code !== '' && code !== 'unknown' && !/^\d{4}$/.test(code);
  const text = explained ? null : plainDetail(detail);
  return text !== null ? `${reason}: ${text}` : reason;
}

// Microphone
export interface MicInput {
  readonly permission: 'unknown' | 'granted' | 'blocked' | 'none';
  readonly sending: 'idle' | 'connecting' | 'sending' | 'failed';
  readonly retrying: boolean;
  readonly hasSignal: boolean;
  readonly muted: boolean;
  readonly level: number;
  /** The chosen input's name; null when the browser gives none. */
  readonly device: string | null;
  /** This browser is the one that sends (another tab or device may be sending). */
  readonly sendsHere: boolean;
}

export function micRow(m: MicInput, tr: Tr): Row {
  const details = [m.device !== null ? tr('ls.mic.device', { name: m.device }) : tr('ls.mic.noDevice'), tr('ls.mic.level', { n: Math.round(m.level * 100) })];
  if (!m.sendsHere) return { tone: 'idle', summary: tr('ls.mic.otherTab'), details };
  if (m.permission === 'blocked') return { tone: 'bad', summary: tr('ls.mic.blocked'), details };
  if (m.permission === 'none') return { tone: 'bad', summary: tr('ls.mic.none'), details };
  if (m.muted) return { tone: 'bad', summary: tr('ls.mic.muted'), details };
  if (m.sending === 'failed') return { tone: 'bad', summary: m.retrying ? tr('ls.mic.retrying') : tr('ls.mic.notSending'), details };
  if (m.sending === 'connecting') return { tone: 'warn', summary: tr('ls.mic.connecting'), details };
  if (m.sending !== 'sending') return { tone: 'warn', summary: tr('ls.mic.notSending'), details };
  if (!m.hasSignal) return { tone: 'warn', summary: tr('ls.mic.silent'), details };
  return { tone: 'ok', summary: tr('ls.mic.sending'), details };
}

// Connection to LiveKit
export type Quality = 'excellent' | 'good' | 'poor' | 'lost' | 'unknown';
export interface LinkInput {
  readonly quality: Quality;
  readonly rttMs: number | null;
  readonly lossPct: number | null;
  readonly upKbps: number | null;
  readonly reconnects: number;
  /** Whether the microphone is in the room at all (sending). */
  readonly inRoom: boolean;
}

export function linkRow(l: LinkInput, tr: Tr): Row {
  const dash = '–';
  const details = [
    tr('ls.link.rtt', { n: l.rttMs !== null ? Math.round(l.rttMs) : dash }),
    tr('ls.link.loss', { n: l.lossPct !== null ? l.lossPct.toFixed(1) : dash }),
    tr('ls.link.up', { n: l.upKbps !== null ? Math.round(l.upKbps) : dash }),
    tr('ls.link.reconnects', { n: l.reconnects }),
  ];
  if (!l.inRoom) return { tone: 'idle', summary: tr('ls.link.notInRoom'), details };
  const tone: Tone = l.quality === 'excellent' || l.quality === 'good' ? 'ok' : l.quality === 'poor' ? 'warn' : l.quality === 'lost' ? 'bad' : 'idle';
  return { tone, summary: tr(`ls.q.${l.quality}`), details };
}

/**
 * Upload figures from two readings of the sender's WebRTC stats (cumulative
 * counters): bitrate over the interval, and the share of packets lost in it.
 */
export interface SenderReading {
  readonly at: number;
  readonly bytesSent?: number | undefined;
  readonly packetsSent?: number | undefined;
  readonly packetsLost?: number | undefined;
  /** Seconds, as WebRTC reports it. */
  readonly roundTripTime?: number | undefined;
}
export function senderFigures(prev: SenderReading | null, cur: SenderReading): { rttMs: number | null; lossPct: number | null; upKbps: number | null } {
  const rttMs = cur.roundTripTime !== undefined ? cur.roundTripTime * 1000 : null;
  if (prev === null || cur.at <= prev.at) return { rttMs, lossPct: null, upKbps: null };
  const seconds = (cur.at - prev.at) / 1000;
  const bytes = cur.bytesSent !== undefined && prev.bytesSent !== undefined ? cur.bytesSent - prev.bytesSent : null;
  const upKbps = bytes !== null && bytes >= 0 ? (bytes * 8) / 1000 / seconds : null;
  const sent = cur.packetsSent !== undefined && prev.packetsSent !== undefined ? cur.packetsSent - prev.packetsSent : null;
  const lost = cur.packetsLost !== undefined && prev.packetsLost !== undefined ? Math.max(0, cur.packetsLost - prev.packetsLost) : null;
  const lossPct = sent !== null && lost !== null && sent + lost > 0 ? (lost / (sent + lost)) * 100 : sent !== null && sent > 0 ? 0 : null;
  return { rttMs, lossPct, upKbps };
}

// Translation engine: one row per stream
const STATE_TONE: Readonly<Record<StreamState, Tone>> = { running: 'ok', starting: 'warn', reconnecting: 'warn', waiting: 'idle', stopped: 'idle', error: 'bad' };
/** Translated audio this long ago, while people listen, is worth a look (a quiet speaker also explains it). */
export const QUIET_OUTPUT_MS = 60_000;

export function streamRow(s: StreamDiagnostics, tr: Tr): Row & { readonly label: string } {
  let tone = STATE_TONE[s.state];
  const parts = [tr(`ls.state.${s.state}`)];
  if (s.state !== 'running' && s.problem !== null) parts.push(reasonWithDetail(s.problem.code, s.problem.detail, tr));
  if (s.muted) parts.push(tr('ls.engine.muted'));
  const details: string[] = [];
  details.push(s.latencyMs !== null ? tr('ls.engine.delay', { s: seconds(s.latencyMs) }) : tr('ls.engine.noDelay'));
  details.push(s.lastOutputAgoMs !== null ? tr('ls.engine.last', { s: seconds(s.lastOutputAgoMs) }) : tr('ls.engine.noOutput'));
  details.push(tr('ls.engine.voice', { voice: tr(voiceLabelKey(s.voice)) }));
  details.push(tr('ls.engine.listeners', { n: s.consumers }));
  if (s.reconnects > 0) details.push(tr('ls.engine.reconnects', { n: s.reconnects }));
  if (s.problem?.detail != null && s.state !== 'running') details.push(s.problem.detail);
  if (tone === 'ok' && !s.muted && s.consumers > 0 && s.lastOutputAgoMs !== null && s.lastOutputAgoMs > QUIET_OUTPUT_MS) {
    tone = 'warn';
    parts.push(tr('ls.engine.quiet', { s: seconds(s.lastOutputAgoMs) }));
  }
  return { label: streamLabel(s.key), tone, summary: parts.join(' · '), details };
}

// Listeners
export function listenersRow(roster: readonly ListenerInfo[], tr: Tr): Row & { readonly byLanguage: readonly (readonly [string, number])[] } {
  const listeners = roster.filter((p) => p.role === 'listener');
  const counts = new Map<string, number>();
  for (const p of listeners) {
    const key = (p.language ?? '?').toUpperCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const byLanguage = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const poor = listeners.filter((p) => p.health.weak).length;
  const summary = [tr('ls.listeners.total', { n: listeners.length })];
  if (poor > 0) summary.push(tr('ls.listeners.poor', { n: poor }));
  const tone: Tone = listeners.length === 0 ? 'idle' : poor > 0 && poor * 4 >= listeners.length ? 'warn' : 'ok';
  return { tone, summary: summary.join(' · '), details: byLanguage.map(([lang, n]) => `${lang}: ${String(n)}`), byLanguage };
}

// Songs
export function songsRow(songs: LiveStatusView['songs'], originalOnNow: boolean, tr: Tr): Row {
  const original = tr('ls.songs.original', { state: songs.songOriginal ? (originalOnNow ? tr('ls.songs.originalNow') : tr('ls.on')) : tr('ls.off') });
  if (!songs.online) return { tone: 'idle', summary: tr('ls.songs.offline'), details: [original] };
  if (songs.current === null) return { tone: 'idle', summary: tr('ls.songs.none'), details: [original] };
  const state = songs.current.state ?? 'waiting';
  const tone: Tone = state === 'ready' || state === 'cache' ? 'ok' : state === 'quota' ? 'bad' : state === 'none' ? 'idle' : 'warn';
  const name = songs.current.label !== '' ? `${songs.current.title} · ${songs.current.label}` : songs.current.title;
  return { tone, summary: `${name}: ${tr(`ls.song.${state}`)}`, details: [original] };
}

// Demo churches
export function demoRow(demo: LiveStatusView['demo'], tr: Tr): Row | null {
  if (demo === null) return null;
  if (demo.ended) return { tone: 'bad', summary: tr('ls.demo.ended'), details: [] };
  if (demo.limitMinutes === null) return { tone: 'ok', summary: tr('ls.demo.noLimit', { used: demo.usedMinutes }), details: [] };
  const left = demo.limitMinutes - demo.usedMinutes;
  const tone: Tone = demo.limitReached || left <= 0 ? 'bad' : left <= Math.max(5, demo.limitMinutes * 0.1) ? 'warn' : 'ok';
  return { tone, summary: tr('ls.demo.minutes', { used: demo.usedMinutes, limit: demo.limitMinutes }), details: [] };
}

// Engine-minutes: today in the row, the month and the languages behind "Detalii"
export function usageRow(usage: EngineUsageView | undefined, lang: string, tr: Tr): Row | null {
  if (usage === undefined) return null;
  const details = [`${tr('consum.month')}: ${usageText(usage.month, lang)}`, ...usage.languages.map((l) => tr('ls.usage.language', { language: streamLabel(l.language), today: l.today, month: l.month }))];
  if (usage.pricePerMinute === null) details.push(tr('ls.usage.noPrice'));
  const parts = [tr('ls.usage.today', { used: usageText(usage.today, lang) })];
  if (usage.warning?.reached === true) parts.push(tr('ls.usage.warning', { percent: usage.warning.percent, limit: usage.warning.minutes }));
  return { tone: usage.warning?.reached === true ? 'warn' : 'ok', summary: parts.join(' · '), details };
}

// Saving on silence: the mode, and the gate right now
export function silenceRow(silence: LiveStatusView['silence'], tr: Tr): Row | null {
  if (silence === undefined) return null;
  const { mode, open } = silence;
  const parts = [tr(`silence.${mode}`)];
  if (mode === 'off') parts.push(tr('ls.silence.always'));
  else if (open !== null) parts.push(tr(open ? 'ls.silence.open' : 'ls.silence.closed'));
  return { tone: open === false ? 'idle' : 'ok', summary: parts.join(' · '), details: mode === 'off' ? [tr('silence.off.hint')] : [tr(`silence.${mode}.hint`), tr('silence.close')] };
}

// ── Timeline ──────────────────────────────────────────────────────────────
/** "10:31:02" in the given time zone (the browser's own when absent). */
export function clock(ms: number, timeZone?: string): string {
  return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, ...(timeZone !== undefined ? { timeZone } : {}) }).format(new Date(ms));
}

/** One event in plain words, without its time. */
export function eventText(e: LiveEventView, tr: Tr): string {
  const s = e.ms !== null ? seconds(e.ms) : null;
  switch (e.kind) {
    case 'service_stop':
      return tr('ls.ev.service_stop', { why: tr(`ls.why.${e.code === 'demo' || e.code === 'shutdown' ? e.code : 'team'}`) });
    case 'mic_joined':
      return e.code === 'standby' ? tr('ls.ev.mic_standby') : tr('ls.ev.mic_joined');
    case 'livekit_reconnected':
    case 'op_reconnected':
      return s !== null ? tr(`ls.ev.${e.kind}`, { s }) : tr(`ls.ev.${e.kind}_now`);
    case 'op_quality':
    {
      const q = e.code !== null && ['excellent', 'good', 'poor', 'lost'].includes(e.code) ? e.code : 'unknown';
      return tr('ls.ev.op_quality', { quality: tr(`ls.q.${q}`) });
    }
    case 'engine_drop':
      return reasonWithDetail(e.code, e.detail, tr);
    case 'engine_reconnect':
      if (s === null) return tr('ls.ev.engine_reconnect_now');
      return e.code !== null ? tr('ls.ev.engine_reconnect', { reason: reasonText(e.code, tr), s }) : tr('ls.ev.engine_reconnect_plain', { s });
    case 'engine_error':
    case 'engine_failing':
    case 'engine_start_failed':
    case 'song_failed':
      return tr(`ls.ev.${e.kind}`, { reason: reasonWithDetail(e.code, e.detail, tr) });
    case 'engine_restart':
      return e.code === 'ok' ? tr('ls.ev.engine_restart') : tr('ls.ev.engine_restart_failed', { reason: reasonWithDetail(e.code, e.detail, tr) });
    case 'silence_gate': {
      const buffer = /buffer=(\d+)ms/.exec(e.detail ?? '')?.[1];
      return tr(e.code === 'open' ? 'ls.ev.silence_gate_open' : 'ls.ev.silence_gate', { s: s ?? '?', buffer: buffer !== undefined ? seconds(Number(buffer)) : '?' });
    }
    case 'jump_live':
      return tr('ls.ev.jump_live', { s: s ?? '?' });
    case 'song_translated':
      return tr('ls.ev.song_translated', { langs: (e.code ?? '').toUpperCase().split(',').join(', ') });
    default: {
      const text = tr(`ls.ev.${e.kind}`);
      return text !== '' ? text : e.kind;
    }
  }
}

/** One timeline line: "10:31:02 EN: Google a închis sesiunea (1011), reconectat în 2 s". */
export function timelineLine(e: LiveEventView, tr: Tr, timeZone?: string): string {
  const who = e.lang !== null ? `${streamLabel(e.lang)}: ` : '';
  return `${clock(e.atMs, timeZone)} ${who}${eventText(e, tr)}`;
}

/** The timeline newest first, at most `max` lines. */
export function timeline(events: readonly LiveEventView[], tr: Tr, max = 30, timeZone?: string): string[] {
  return [...events]
    .sort((a, b) => b.atMs - a.atMs || b.id - a.id)
    .slice(0, max)
    .map((e) => timelineLine(e, tr, timeZone));
}

/** What "Copiază" puts on the clipboard: a heading line, then the timeline. */
export function copyText(heading: string, lines: readonly string[]): string {
  return [heading, ...lines].join('\n');
}
