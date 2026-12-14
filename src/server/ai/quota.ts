/**
 * The text model's quota: telling a spent daily quota from a short rate limit,
 * holding requests back while the daily quota is spent, and counting the
 * requests made each day.
 *
 * On 2026-12-14 the Google key was on the free tier (500 requests a day for the
 * text model). Song translation spent them in one evening; from then on every
 * request came back 429 with "limit: 500 requests per day … Please retry in
 * 12h40m", and the app kept asking. Now:
 *
 *   - A 429 that names a per-day limit, or asks to wait a minute or more, closes
 *     the gate until the time Google gives (or, when it gives none, until the
 *     next midnight Pacific time, when Google's docs say daily quotas reset:
 *     https://ai.google.dev/gemini-api/docs/rate-limits). No text request is
 *     sent while it is closed; callers get a `QuotaSpentError` at once.
 *   - Any other 429 is a short rate limit: the request is tried again after the
 *     delay Google asks for, or a short backoff, a few times (the SDK's own
 *     retry of 429s is turned off in text.ts so it does not spend requests on a
 *     spent daily quota).
 *
 * Every request handed to the model counts, per Pacific day, so the team can
 * see the usage in Settings. The rate limits are per Google project, not per
 * church, so the gate and the count are the whole server's.
 */
import type { DB } from '../db/db.ts';
import type { Logger } from '../logger.ts';
import type { ItemsRequest, StringsRequest, TextTranslator, TranslateRequest } from './text.ts';

/** Google resets daily quotas at midnight in this zone. */
export const QUOTA_ZONE = 'America/Los_Angeles';
/** A wait of at least this long is not a short rate limit. */
export const LONG_WAIT_MS = 60_000;
/** Waits before trying again after a short rate limit that gave no delay. */
const SHORT_RETRIES_MS = [1000, 2000, 4000];
/** A short rate limit asking for longer than this is waited out only this long. */
const MAX_SHORT_WAIT_MS = 20_000;

export interface RateLimit {
  readonly kind: 'daily' | 'short';
  /** How long Google asks to wait, when it says. */
  readonly retryAfterMs: number | null;
}

/** The error text, body and details of an SDK error, as one string to search. */
function errorText(err: unknown): string {
  if (typeof err !== 'object' || err === null) return String(err);
  const e = err as { message?: unknown; body?: unknown; error?: unknown };
  const parts = [typeof e.message === 'string' ? e.message : ''];
  if (typeof e.body === 'string') parts.push(e.body);
  else if (e.error !== undefined) {
    try {
      parts.push(JSON.stringify(e.error));
    } catch {
      // not serialisable: the message is enough
    }
  }
  return parts.join(' ');
}

/** "45540s", "45540.2s" (a RetryInfo delay) or "12h40m", "3m", "20s", "1h2m3s" (in the message). */
function retryDelayMs(text: string, err: unknown): number | null {
  const info = /retryDelay\\?"?\s*:\s*\\?"([\d.]+)s/i.exec(text);
  if (info?.[1] !== undefined) return Math.round(Number(info[1]) * 1000);
  const said = /retry in\s+((?:[\d.]+\s*(?:h|hours?|m|min|minutes?|s|sec|seconds?)\s*)+)/i.exec(text);
  if (said?.[1] !== undefined) {
    let ms = 0;
    for (const m of said[1].matchAll(/([\d.]+)\s*(h|hours?|m|min|minutes?|s|sec|seconds?)/gi)) {
      const n = Number(m[1]);
      const unit = (m[2] ?? 's').toLowerCase();
      ms += unit.startsWith('h') ? n * 3_600_000 : unit.startsWith('m') ? n * 60_000 : n * 1000;
    }
    if (ms > 0) return Math.round(ms);
  }
  const headers = (err as { headers?: { get?: (name: string) => string | null } } | null)?.headers;
  const header = typeof headers?.get === 'function' ? headers.get('retry-after') : null;
  if (typeof header === 'string' && /^\d+(\.\d+)?$/.test(header.trim())) return Math.round(Number(header) * 1000);
  return null;
}

/** Whether an error from the model is a rate limit, and which kind. Null for any other error. */
export function rateLimitOf(err: unknown): RateLimit | null {
  const status = typeof err === 'object' && err !== null ? (err as { status?: unknown }).status : undefined;
  const text = errorText(err);
  if (status !== 429 && !/\b429\b|RESOURCE_EXHAUSTED/.test(text)) return null;
  const retryAfterMs = retryDelayMs(text, err);
  const perDay = /per[\s_-]?day|PerDay|requests_per_day|daily/i.test(text);
  return { kind: perDay || (retryAfterMs !== null && retryAfterMs >= LONG_WAIT_MS) ? 'daily' : 'short', retryAfterMs };
}

/** The calendar day in Google's quota zone, "2026-12-14". */
export function quotaDay(atMs: number): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: QUOTA_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(atMs));
}

/** Minutes the quota zone is ahead of UTC at this instant (negative: behind). */
function zoneOffsetMin(atMs: number): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: QUOTA_ZONE, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(new Date(atMs));
  const get = (type: string): number => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'));
  return Math.round((asUtc - Math.floor(atMs / 60_000) * 60_000) / 60_000);
}

/** The next midnight in Google's quota zone, when daily quotas reset. */
export function nextQuotaReset(atMs: number): number {
  const [y, m, d] = quotaDay(atMs).split('-').map(Number);
  const localMidnight = Date.UTC(y ?? 1970, (m ?? 1) - 1, (d ?? 1) + 1);
  let reset = localMidnight - zoneOffsetMin(atMs) * 60_000;
  // A change of daylight saving time between now and then moves it by an hour.
  reset = localMidnight - zoneOffsetMin(reset) * 60_000;
  return reset;
}

/** Thrown, without a request, while the daily quota is spent. */
export class QuotaSpentError extends Error {
  readonly until: number;
  constructor(until: number) {
    super(`The text model's daily quota is spent until ${new Date(until).toISOString()}.`);
    this.name = 'QuotaSpentError';
    this.until = until;
  }
}

export function isQuotaSpent(err: unknown): err is QuotaSpentError {
  return err instanceof QuotaSpentError;
}

export interface QuotaState {
  /** When the daily quota is spent: until when (ms since the epoch); otherwise null. */
  readonly spentUntil: number | null;
}

/** The gate: closed while the daily quota is spent. */
export class TextQuota {
  readonly #now: () => number;
  #until: number | null = null;
  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  get state(): QuotaState {
    return { spentUntil: this.spentUntil };
  }

  /** Until when requests are held back; null when they may be sent. */
  get spentUntil(): number | null {
    if (this.#until !== null && this.#now() >= this.#until) this.#until = null;
    return this.#until;
  }

  get open(): boolean {
    return this.spentUntil === null;
  }

  /** The daily quota is spent until `until`. */
  close(until: number): void {
    this.#until = Math.max(until, this.#until ?? 0);
  }
}

/** Requests per Pacific day, on disk so a restart does not lose the day's count. */
export class TextUsageStore {
  readonly #db: DB;
  constructor(db: DB) {
    this.#db = db;
  }

  add(day: string, n = 1): void {
    this.#db.prepare('INSERT INTO text_usage (day, requests) VALUES (?, ?) ON CONFLICT(day) DO UPDATE SET requests = requests + excluded.requests').run(day, n);
  }

  count(day: string): number {
    const row = this.#db.prepare('SELECT requests FROM text_usage WHERE day = ?').get(day) as { requests: number } | undefined;
    return row?.requests ?? 0;
  }
}

export interface MeteredDeps {
  readonly inner: TextTranslator;
  readonly quota: TextQuota;
  readonly usage: TextUsageStore | null;
  readonly log: Logger;
  readonly now?: () => number;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly shortRetriesMs?: readonly number[];
}

/**
 * The translator every caller uses: counts each request, holds requests back
 * while the daily quota is spent, and tries a short rate limit again.
 */
export class MeteredTranslator implements TextTranslator {
  readonly #d: MeteredDeps;
  readonly #now: () => number;
  readonly #sleep: (ms: number) => Promise<void>;
  readonly #retries: readonly number[];
  readonly translateStrings?: (request: StringsRequest) => Promise<Record<string, string>>;
  readonly translateItems?: (request: ItemsRequest) => Promise<Record<string, Record<string, string>>>;

  constructor(deps: MeteredDeps) {
    this.#d = deps;
    this.#now = deps.now ?? Date.now;
    this.#sleep = deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.#retries = deps.shortRetriesMs ?? SHORT_RETRIES_MS;
    const { inner } = deps;
    if (inner.translateStrings) {
      const strings = inner.translateStrings.bind(inner);
      this.translateStrings = (request) => this.#run(() => strings(request));
    }
    if (inner.translateItems) {
      const items = inner.translateItems.bind(inner);
      this.translateItems = (request) => this.#run(() => items(request));
    }
  }

  get model(): string | undefined {
    return this.#d.inner.model;
  }

  translate(request: TranslateRequest): Promise<Record<string, string>> {
    return this.#run(() => this.#d.inner.translate(request));
  }

  /** Requests counted today (Pacific day). */
  today(): number {
    return this.#d.usage?.count(quotaDay(this.#now())) ?? 0;
  }

  async #run<T>(work: () => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const spent = this.#d.quota.spentUntil;
      if (spent !== null) throw new QuotaSpentError(spent);
      this.#d.usage?.add(quotaDay(this.#now()));
      try {
        return await work();
      } catch (err) {
        const limit = rateLimitOf(err);
        if (!limit) throw err;
        if (limit.kind === 'daily') {
          const until = limit.retryAfterMs !== null ? this.#now() + limit.retryAfterMs : nextQuotaReset(this.#now());
          this.#d.quota.close(until);
          this.#d.log.warn('text model daily quota spent: no text requests until then', { until: new Date(until).toISOString() });
          throw new QuotaSpentError(until);
        }
        const backoff = this.#retries[attempt];
        if (backoff === undefined) throw err;
        await this.#sleep(Math.min(Math.max(limit.retryAfterMs ?? 0, backoff), MAX_SHORT_WAIT_MS));
      }
    }
  }
}
