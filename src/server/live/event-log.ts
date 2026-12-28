/**
 * LIVE-STATUS: the live event log. Everything that happens in a church's live
 * translation (start and stop, the microphone joining or leaving the room,
 * LiveKit reconnecting, each language's Gemini session opening, closing or
 * failing, the daily quota, songs, the demo limit) is
 *
 *   - written as one line in the server log, searchable in Render's logs:
 *       live_event church=<slug> lang=<x> kind=<kind> code=<code> detail=<detail>
 *     (a missing value is "-"; a value with a space or a quote is in double
 *     quotes, JSON-escaped);
 *   - kept in the database, the last 500 per church and for 7 days, for the
 *     operator's status card (GET /api/live/status).
 *
 * Never audio, never transcript text, never a secret: a kind, a code and a
 * short technical detail, cut to 160 characters, with anything that looks like
 * a key or a token taken out before it is written anywhere.
 */
import { isBillingRefusal } from '../../engine-test/billing.ts';
import type { DB } from '../db/db.ts';
import type { Logger } from '../logger.ts';

export const LIVE_EVENT_KINDS = [
  // The service
  'service_start',
  'service_stop',
  // The operator's microphone, as the server's LiveKit worker sees it
  'mic_joined',
  'mic_left',
  // The server's own LiveKit connection
  'livekit_reconnecting',
  'livekit_reconnected',
  'livekit_lost',
  'livekit_rejoined',
  // The operator's browser and LiveKit (reported by the operator's page)
  'op_reconnecting',
  'op_reconnected',
  'op_lost',
  'op_quality',
  // One language's translation (one Gemini session per language)
  'lang_start',
  'lang_stop',
  'engine_open',
  'engine_drop',
  'engine_reconnect',
  'engine_error',
  'engine_failing',
  'engine_start_failed',
  'engine_restart',
  // SILENCE-GENTLE: the microphone is held back (closed) or sent again (open), by the church's silence mode
  'silence_gate',
  // Nobody spoke for five minutes: every session closed; and opened again at the next word
  'silence_close',
  'silence_reopen',
  // Google's credit is spent: nothing is tried again until the team presses Restart
  'credits_out',
  'jump_live',
  'stream_capped',
  // Text translation and songs
  'quota_spent',
  'song_translated',
  'song_cached',
  'song_failed',
  'song_quota',
  // Demo churches
  'demo_limit',
  'demo_ended',
] as const;
export type LiveEventKind = (typeof LIVE_EVENT_KINDS)[number];

/** What the operator's page may report itself (POST /api/live/events). */
export const OPERATOR_EVENT_KINDS = ['op_reconnecting', 'op_reconnected', 'op_lost', 'op_quality'] as const satisfies readonly LiveEventKind[];

export interface LiveEventInput {
  readonly kind: LiveEventKind;
  /** The language it is about; absent for the whole service. */
  readonly lang?: string | null;
  /** A short machine code: a WebSocket close code, `quota`, `invalid_key`, `limit` … */
  readonly code?: string | number | null;
  /** A short technical detail (English); never transcript text. */
  readonly detail?: string | null;
  /** A duration that belongs to the event (how long a reconnect took), in ms. */
  readonly ms?: number | null;
}

export interface LiveEvent {
  readonly id: number;
  readonly atMs: number;
  readonly lang: string | null;
  readonly kind: LiveEventKind;
  readonly code: string | null;
  readonly detail: string | null;
  readonly ms: number | null;
}

/** Kept per church. */
export const KEEP_EVENTS = 500;
/** Kept for this long. */
export const KEEP_MS = 7 * 24 * 60 * 60 * 1000;
const SWEEP_MS = 60 * 60 * 1000;
const DETAIL_MAX = 160;

/**
 * Takes out of a detail what must never be logged: anything that looks like an
 * API key, a bearer token, a JWT or a `key=` / `token=` / `secret=` parameter,
 * and control characters. Then cuts it to 160 characters.
 */
export function cleanDetail(text: string | null | undefined): string | null {
  if (text === null || text === undefined) return null;
  let out = text
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/AIza[0-9A-Za-z_-]{10,}/g, '[key]')
    .replace(/\beyJ[0-9A-Za-z_-]{8,}\.[0-9A-Za-z_-]{8,}\.[0-9A-Za-z_-]*/g, '[token]')
    .replace(/\b(bearer)\s+[^\s,;]+/gi, '$1 [token]')
    .replace(/\b(key|api_?key|token|secret|password|access_token|sig|signature)=([^\s&,;]+)/gi, '$1=[redacted]')
    .replace(/\s+/g, ' ')
    .trim();
  if (out.length > DETAIL_MAX) out = `${out.slice(0, DETAIL_MAX - 1)}…`;
  return out === '' ? null : out;
}

function logValue(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') return '-';
  const text = String(value);
  return /[\s"=\\]/.test(text) ? JSON.stringify(text) : text;
}

/** The exact log line for one event. Exported for tests. */
export function formatLiveEventLine(fields: { church: string; lang?: string | null; kind: string; code?: string | number | null; detail?: string | null }): string {
  return `live_event church=${logValue(fields.church)} lang=${logValue(fields.lang)} kind=${logValue(fields.kind)} code=${logValue(fields.code)} detail=${logValue(fields.detail)}`;
}

/**
 * Sorts an engine failure into a code the operator's card can word:
 * `livekit` (the translated track could not be published), `credits` (the
 * prepaid Gemini credit is spent, or billing stopped it another way), `invalid_key`, `quota`, `model`,
 * `permission`, `timeout`, `unavailable`, `network`, or the WebSocket close code
 * when Google closed the session for another reason, or `unknown`.
 *
 * Google's own reasons arrive cut to 123 bytes (the WebSocket limit), so
 * `credits` must be told from the start of the sentence.
 */
export function engineErrorCode(message: string, closeCode?: number | null): string {
  const m = message.toLowerCase();
  if (m.startsWith('livekit')) return 'livekit';
  if (isBillingRefusal(message)) return 'credits';
  if (/api.?key.*(not valid|invalid|expired)|invalid.*api.?key|api_key_invalid|unauthenticated|\b401\b/.test(m)) return 'invalid_key';
  if (/quota|resource.?exhausted|rate.?limit|\b429\b|too many requests/.test(m)) return 'quota';
  if (/\bmodels?\b.*(not found|not supported)|model_not_found/.test(m)) return 'model';
  if (/permission|forbidden|\b403\b|not allowed|billing|denied access/.test(m)) return 'permission';
  if (/timed? ?out|did not open within|timeout/.test(m)) return 'timeout';
  if (/service is currently unavailable|\bunavailable\b|overloaded|\b503\b/.test(m)) return 'unavailable';
  if (closeCode !== null && closeCode !== undefined && closeCode > 0) return String(closeCode);
  if (/network|econn|enotfound|socket|websocket error|fetch failed|getaddrinfo/.test(m)) return 'network';
  return 'unknown';
}

/** The close code inside "closed by server (1011 …)" or the SDK's "closed before setup completed (code 1011)", if any. */
export function closeCodeOf(reason: string): number | null {
  const hit = /\((?:code )?(\d{4})\b/.exec(reason);
  return hit?.[1] !== undefined ? Number(hit[1]) : null;
}

export interface LiveEventLogOptions {
  readonly db: DB;
  readonly log: Logger;
  /** The church's address (slug) for the log line; the id is used when it has none. */
  readonly slugOf: (churchId: string) => string | undefined;
  readonly now?: () => number;
}

interface Row {
  id: number;
  at_ms: number;
  lang: string | null;
  kind: string;
  code: string | null;
  detail: string | null;
  ms: number | null;
}

export class LiveEventLog {
  readonly #db: DB;
  readonly #log: Logger;
  readonly #slugOf: (churchId: string) => string | undefined;
  readonly #now: () => number;

  constructor(options: LiveEventLogOptions) {
    this.#db = options.db;
    this.#log = options.log;
    this.#slugOf = options.slugOf;
    this.#now = options.now ?? Date.now;
  }

  /**
   * Writes one event: the log line, then the row. Never throws (a full disk or a
   * church deleted meanwhile must not break the live path).
   */
  record(churchId: string, event: LiveEventInput): void {
    const detail = cleanDetail(event.detail);
    const code = event.code === null || event.code === undefined ? null : cleanDetail(String(event.code))?.slice(0, 40) ?? null;
    const lang = event.lang ?? null;
    try {
      this.#log.line(formatLiveEventLine({ church: this.#slugOf(churchId) ?? churchId, lang, kind: event.kind, code, detail }));
    } catch {
      /* the log is best effort */
    }
    try {
      const ms = event.ms === null || event.ms === undefined || !Number.isFinite(event.ms) ? null : Math.round(event.ms);
      this.#db.prepare('INSERT INTO live_event (church_id, at_ms, lang, kind, code, detail, ms) VALUES (?, ?, ?, ?, ?, ?, ?)').run(churchId, this.#now(), lang, event.kind, code, detail, ms);
      // Only the newest KEEP_EVENTS stay.
      this.#db
        .prepare('DELETE FROM live_event WHERE church_id = ? AND id <= (SELECT id FROM live_event WHERE church_id = ? ORDER BY id DESC LIMIT 1 OFFSET ?)')
        .run(churchId, churchId, KEEP_EVENTS);
    } catch {
      /* the church may be gone; the log line is written */
    }
  }

  /** A line in the log only, for what belongs to no church (the server-wide quota). */
  logOnly(event: LiveEventInput): void {
    this.#log.line(formatLiveEventLine({ church: '-', lang: event.lang ?? null, kind: event.kind, code: event.code ?? null, detail: cleanDetail(event.detail) }));
  }

  /** The newest events of a church, newest first, within the 7 days. */
  recent(churchId: string, limit = 30): LiveEvent[] {
    const since = this.#now() - KEEP_MS;
    const rows = this.#db
      .prepare('SELECT id, at_ms, lang, kind, code, detail, ms FROM live_event WHERE church_id = ? AND at_ms >= ? ORDER BY id DESC LIMIT ?')
      .all(churchId, since, Math.max(1, Math.min(limit, KEEP_EVENTS))) as Row[];
    return rows.map((r) => ({ id: r.id, atMs: r.at_ms, lang: r.lang, kind: r.kind as LiveEventKind, code: r.code, detail: r.detail, ms: r.ms }));
  }

  /** Deletes what is older than 7 days. Returns how many rows went. */
  sweep(nowMs: number = this.#now()): number {
    return this.#db.prepare('DELETE FROM live_event WHERE at_ms < ?').run(nowMs - KEEP_MS).changes;
  }

  /** Sweeps now and every hour; returns a function that stops it. */
  start(): () => void {
    const run = (): void => {
      try {
        this.sweep();
      } catch (err) {
        this.#log.warn('live event clean-up failed', { error: String(err) });
      }
    };
    run();
    const timer = setInterval(run, SWEEP_MS);
    timer.unref();
    return () => {
      clearInterval(timer);
    };
  }
}
