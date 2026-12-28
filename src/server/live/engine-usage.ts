/**
 * GEMINI-SAVE: how much of the paid live translation a church uses.
 *
 * What is counted: engine-minutes, the audio sent to a language's open engine
 * session. Three languages translated for one minute are three engine-minutes;
 * a silence that is not sent, and a session that is closed, count nothing. The
 * live service reports every piece it sends (`onAudioSent`); it is added up in
 * memory and written every FLUSH_MS, and when a service stops, per church,
 * language and calendar day in Norway (Europe/Oslo).
 *
 * The cost is an estimate only: engine-minutes times the price per minute the
 * owner entered. Google's own bill is the truth.
 */
import type { DB } from '../db/db.ts';
import type { Logger } from '../logger.ts';
import type { ChurchSettings } from '../churches/languages.ts';
import { osloDayOf } from '../../lib/demo.ts';

/** How often the counted audio is written. A crash loses at most this much of the count. */
export const FLUSH_MS = 15_000;
/** The warning starts above this share of the owner's monthly minutes. */
export const WARN_ABOVE = 0.8;

export interface UsagePart {
  readonly minutes: number;
  /** USD, estimated; null while the owner has entered no price. */
  readonly cost: number | null;
}
export interface EngineUsageView {
  readonly today: UsagePart;
  readonly month: UsagePart;
  /** This month per language, the most used first. */
  readonly languages: readonly { readonly language: string; readonly today: number; readonly month: number }[];
  readonly pricePerMinute: number | null;
  /** The owner's monthly minutes, and whether more than WARN_ABOVE of them is used; null = no warning asked for. */
  readonly warning: { readonly minutes: number; readonly percent: number; readonly reached: boolean } | null;
}

export interface EngineUsageOptions {
  readonly db: DB;
  readonly log: Logger;
  readonly settingsOf: (churchId: string) => ChurchSettings;
  readonly now?: () => number;
}

export class EngineUsage {
  readonly #db: DB;
  readonly #log: Logger;
  readonly #settingsOf: (churchId: string) => ChurchSettings;
  readonly #now: () => number;
  /** Counted and not written yet: "church|day|language" → ms. */
  readonly #pending = new Map<string, { readonly churchId: string; readonly day: string; readonly language: string; ms: number }>();
  /** The day is worked out once a minute, not for each of the hundreds of pieces a second (a day begins on a whole minute). */
  #minute = -1;
  #day = '';

  constructor(options: EngineUsageOptions) {
    this.#db = options.db;
    this.#log = options.log;
    this.#settingsOf = options.settingsOf;
    this.#now = options.now ?? Date.now;
  }

  #today(): string {
    const now = this.#now();
    const minute = Math.floor(now / 60_000);
    if (minute !== this.#minute) {
      this.#minute = minute;
      this.#day = osloDayOf(now);
    }
    return this.#day;
  }

  /** `ms` of audio went to this language's engine session just now. */
  add(churchId: string, language: string, ms: number): void {
    const day = this.#today();
    const key = `${churchId}|${day}|${language}`;
    const found = this.#pending.get(key);
    if (found) found.ms += ms;
    else this.#pending.set(key, { churchId, day, language, ms });
  }

  /** Writes what was counted since the last time. Never throws: counting must not break the live path. */
  flush(): void {
    const write = this.#db.prepare(
      `INSERT INTO engine_usage (church_id, day, language, ms) VALUES (?, ?, ?, ?)
       ON CONFLICT (church_id, day, language) DO UPDATE SET ms = ms + excluded.ms`,
    );
    for (const [key, p] of this.#pending) {
      this.#pending.delete(key);
      const ms = Math.round(p.ms);
      if (ms <= 0) continue;
      try {
        write.run(p.churchId, p.day, p.language, ms);
      } catch (err) {
        this.#log.warn('engine usage not written', { churchId: p.churchId, error: String(err) });
      }
    }
  }

  /** Today and this calendar month (Norway), what is not written yet included. */
  view(churchId: string): EngineUsageView {
    this.flush();
    const day = this.#today();
    const rows = this.#db
      .prepare(
        `SELECT language, SUM(ms) AS month, SUM(CASE WHEN day = @day THEN ms ELSE 0 END) AS today
           FROM engine_usage WHERE church_id = @churchId AND day >= @first AND day <= @day GROUP BY language ORDER BY month DESC, language`,
      )
      .all({ churchId, day, first: `${day.slice(0, 7)}-01` }) as { language: string; month: number; today: number }[];
    const { engineMinutePrice: price, engineMinutesWarning: limit } = this.#settingsOf(churchId);
    const part = (ms: number): UsagePart => ({ minutes: Math.round(ms / 60_000), cost: price !== null ? Math.round((ms / 60_000) * price * 100) / 100 : null });
    const month = rows.reduce((sum, r) => sum + r.month, 0);
    const share = limit !== null ? month / 60_000 / limit : 0;
    return {
      today: part(rows.reduce((sum, r) => sum + r.today, 0)),
      month: part(month),
      languages: rows.map((r) => ({ language: r.language, today: Math.round(r.today / 60_000), month: Math.round(r.month / 60_000) })),
      pricePerMinute: price,
      warning: limit !== null ? { minutes: limit, percent: Math.floor(share * 100), reached: share > WARN_ABOVE } : null,
    };
  }

  /** Writes every FLUSH_MS; returns the function that stops it (after a last write). */
  start(): () => void {
    const run = (): void => {
      try {
        this.flush();
      } catch (err) {
        this.#log.warn('engine usage round failed', { error: String(err) });
      }
    };
    const timer = setInterval(run, FLUSH_MS);
    timer.unref();
    return () => {
      clearInterval(timer);
      run();
    };
  }
}
