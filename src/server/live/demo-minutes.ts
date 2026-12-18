/**
 * DEMO-CHURCH: the daily limit of live translation for demo churches, and the
 * demo's end date.
 *
 * How minutes are counted: the time the church's live service runs, from Start
 * to Stop (whatever the number of languages or listeners), is added up per
 * church and per calendar day in Norway (Europe/Oslo). While a service runs, the
 * time since the last count is written every TICK_MS (and once more when it
 * stops), in whole seconds, into `live_usage`; a run across midnight is split
 * between the two days. "Used" = stored seconds of today + the running part not
 * written yet.
 *
 * At the limit (used ≥ live_minutes_per_day × 60), the service is stopped the
 * same way as the operator's Stop, and everyone connected to the church is told
 * (`demo-stop`): the operator sees "Limita zilnică … (N min)", listeners see that
 * the translation ended for today. A Start is refused while today's limit is
 * reached (`409 demo_limit`) and after the demo's last day (`403 demo_ended`); a
 * service still running when the demo ends (midnight) is stopped too.
 * Churches without a limit and normal churches (no demo) are never touched.
 */
import type { DB } from '../db/db.ts';
import type { ChurchStore } from '../churches/churches.ts';
import { AppError } from '../errors.ts';
import type { Logger } from '../logger.ts';
import { demoEnded, osloDayOf } from '../../lib/demo.ts';
import type { RealtimeHub } from './realtime.ts';
import type { LiveServiceRegistry } from './registry.ts';

/** How often a running service's time is counted and the limit checked. */
export const TICK_MS = 15_000;

export interface DemoStatus {
  /** The demo's last day (YYYY-MM-DD); null for a normal church. */
  readonly demoUntil: string | null;
  readonly ended: boolean;
  /** Minutes per day; null = no limit. */
  readonly limitMinutes: number | null;
  /** Whole minutes of live translation today (Europe/Oslo). */
  readonly usedMinutes: number;
  readonly usedSeconds: number;
  readonly limitReached: boolean;
}

export interface DemoMinutesOptions {
  readonly db: DB;
  readonly churches: ChurchStore;
  readonly live: LiveServiceRegistry;
  readonly hub: RealtimeHub;
  readonly log: Logger;
  /** Stops a church's service as the operator's Stop does (service, delays, help threads). */
  readonly stop: (churchId: string) => Promise<void>;
  readonly now?: () => number;
}

/** The first moment of the Norwegian day after `fromMs`'s, searched between two moments a day apart at most. */
function nextOsloMidnight(fromMs: number, toMs: number): number {
  const day = osloDayOf(fromMs);
  let lo = fromMs;
  let hi = toMs;
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (osloDayOf(mid) === day) lo = mid;
    else hi = mid;
  }
  return hi;
}

export class DemoMinutes {
  readonly #db: DB;
  readonly #churches: ChurchStore;
  readonly #log: Logger;
  readonly #hub: RealtimeHub;
  readonly #live: LiveServiceRegistry;
  readonly #stop: (churchId: string) => Promise<void>;
  readonly #now: () => number;
  /** Running services: church → the moment up to which their time is written. */
  readonly #running = new Map<string, number>();
  readonly #stopping = new Set<string>();

  constructor(options: DemoMinutesOptions) {
    this.#db = options.db;
    this.#churches = options.churches;
    this.#log = options.log;
    this.#hub = options.hub;
    this.#live = options.live;
    this.#stop = options.stop;
    this.#now = options.now ?? Date.now;
    options.live.tap({
      onStarted: (churchId) => {
        this.#running.set(churchId, this.#now());
      },
      onStopped: (churchId) => {
        this.#count(churchId, this.#now());
        this.#running.delete(churchId);
      },
    });
  }

  /** Writes the running time since the last count, in whole seconds, to the day(s) it belongs to. */
  #count(churchId: string, nowMs: number): void {
    const start = this.#running.get(churchId);
    if (start === undefined || nowMs <= start) return;
    let from: number = start;
    for (;;) {
      const day = osloDayOf(from);
      const end: number = osloDayOf(nowMs) === day ? nowMs : nextOsloMidnight(from, nowMs);
      const seconds = Math.floor((end - from) / 1000);
      if (seconds > 0) this.#add(churchId, day, seconds);
      if (end === nowMs) {
        // The part under a second waits for the next count.
        from += Math.max(seconds, 0) * 1000;
        break;
      }
      // Across midnight: the old day takes its part, the count goes on from midnight.
      from = end;
    }
    this.#running.set(churchId, from);
  }

  #add(churchId: string, day: string, seconds: number): void {
    this.#db
      .prepare(
        `INSERT INTO live_usage (church_id, day, seconds) VALUES (?, ?, ?)
         ON CONFLICT (church_id, day) DO UPDATE SET seconds = seconds + excluded.seconds`,
      )
      .run(churchId, day, seconds);
  }

  /** Seconds of live translation of a church on a day (YYYY-MM-DD, Norway), the running part included. */
  usedSeconds(churchId: string, nowMs: number = this.#now()): number {
    const day = osloDayOf(nowMs);
    const row = this.#db.prepare('SELECT seconds FROM live_usage WHERE church_id = ? AND day = ?').get(churchId, day) as { seconds: number } | undefined;
    const since = this.#running.get(churchId);
    const pending = since !== undefined && since < nowMs && osloDayOf(since) === day ? Math.floor((nowMs - since) / 1000) : 0;
    return (row?.seconds ?? 0) + pending;
  }

  status(churchId: string, nowMs: number = this.#now()): DemoStatus {
    const church = this.#churches.getById(churchId);
    const limitMinutes = church?.demoUntil != null ? church.liveMinutesPerDay : null;
    const usedSeconds = this.usedSeconds(churchId, nowMs);
    return {
      demoUntil: church?.demoUntil ?? null,
      ended: demoEnded(church?.demoUntil, nowMs),
      limitMinutes,
      usedMinutes: Math.floor(usedSeconds / 60),
      usedSeconds,
      limitReached: limitMinutes !== null && usedSeconds >= limitMinutes * 60,
    };
  }

  /** Refuses a Start after the demo's end and while today's limit is reached. */
  assertMayStart(churchId: string): void {
    const s = this.status(churchId);
    if (s.ended) throw new AppError(403, 'demo_ended', 'The demo of this church has ended.');
    if (s.limitReached) throw new AppError(409, 'demo_limit', `The daily limit of ${String(s.limitMinutes)} minutes of live translation is reached.`);
  }

  /** One round: counts every running service and stops those over their limit or past their demo's end. */
  async tick(nowMs: number = this.#now()): Promise<void> {
    for (const churchId of [...this.#running.keys()]) {
      this.#count(churchId, nowMs);
      const s = this.status(churchId, nowMs);
      const reason = s.ended ? 'ended' : s.limitReached ? 'limit' : null;
      if (reason === null || this.#stopping.has(churchId)) continue;
      this.#stopping.add(churchId);
      try {
        this.#log.info('demo: live translation stopped', { churchId, reason, limitMinutes: s.limitMinutes, usedSeconds: s.usedSeconds });
        this.#live.recordEvent(churchId, { kind: reason === 'ended' ? 'demo_ended' : 'demo_limit', code: reason, detail: `used ${String(s.usedMinutes)} of ${s.limitMinutes !== null ? String(s.limitMinutes) : '-'} min today` });
        await this.#stop(churchId);
        this.#hub.toChurch(churchId, { t: 'demo-stop', reason, minutes: s.limitMinutes });
      } finally {
        this.#stopping.delete(churchId);
      }
    }
  }

  /** Runs a round every TICK_MS; returns the function that stops it. */
  start(): () => void {
    const timer = setInterval(() => {
      this.tick().catch((err: unknown) => {
        this.#log.warn('demo minutes round failed', { error: String(err) });
      });
    }, TICK_MS);
    timer.unref();
    return () => {
      clearInterval(timer);
    };
  }
}
