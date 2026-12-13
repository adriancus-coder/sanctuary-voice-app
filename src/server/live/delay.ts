/**
 * Per-listener delay, kept in memory for the length of a service.
 *
 * What a listener waits is two things added together:
 *   - translation time — the engine's own delay plus what is queued, the same
 *     for everyone on a language (measured on the server);
 *   - delivery time — from the server handing translated audio to the media
 *     path until the phone plays it: the trip to the phone plus the phone's
 *     playout buffer (reported by the phone each time it receives a mark).
 *
 * Headphone delay (Bluetooth especially) happens after the phone and cannot be
 * measured from here; the operator screen says so.
 *
 * `DelayTracker` keeps a thinned series per device so the operator can see how
 * a listener's delay changed over the service, and yields a summary for the
 * diagnostics record when the device leaves.
 */
export interface Delivery {
  /** Server → phone, measured on the app's own channel with clocks aligned by ping. */
  readonly transitMs: number;
  /** The phone's playout (jitter) buffer; null when the browser does not report it. */
  readonly bufferMs: number | null;
  readonly totalMs: number;
  readonly atMs: number;
}

export interface DelaySample {
  readonly atMs: number;
  /** Null until the engine's delay has been measured at least once. */
  readonly translationMs: number | null;
  readonly deliveryMs: number;
}

export interface DelaySummary {
  readonly samples: number;
  readonly avgDeliveryMs: number;
  readonly maxDeliveryMs: number;
}

/** Reads a phone's report into a delivery, or null when it cannot be believed. */
export function toDelivery(report: { transitMs: number; bufferMs: number | null }, nowMs: number): Delivery | null {
  const { transitMs, bufferMs } = report;
  // A negative or huge trip means the phone's clock was not aligned yet.
  if (!Number.isFinite(transitMs) || transitMs < -50 || transitMs > 60_000) return null;
  const buffer = bufferMs !== null && Number.isFinite(bufferMs) && bufferMs >= 0 && bufferMs < 60_000 ? Math.round(bufferMs) : null;
  const transit = Math.max(0, Math.round(transitMs));
  return { transitMs: transit, bufferMs: buffer, totalMs: transit + (buffer ?? 0), atMs: nowMs };
}

export class DelayTracker {
  readonly #bucketMs: number;
  readonly #maxSamples: number;
  readonly #series = new Map<string, DelaySample[]>();

  constructor(options: { bucketMs?: number; maxSamples?: number } = {}) {
    this.#bucketMs = options.bucketMs ?? 10_000;
    this.#maxSamples = options.maxSamples ?? 720; // two hours at one per 10 s
  }

  #key(churchId: string, deviceCode: string): string {
    return `${churchId}\u0000${deviceCode}`;
  }

  /** Adds a sample; within one time bucket the newest replaces the previous. */
  record(churchId: string, deviceCode: string, sample: DelaySample): void {
    const key = this.#key(churchId, deviceCode);
    let list = this.#series.get(key);
    if (!list) {
      list = [];
      this.#series.set(key, list);
    }
    const last = list[list.length - 1];
    if (last && Math.floor(last.atMs / this.#bucketMs) === Math.floor(sample.atMs / this.#bucketMs)) list[list.length - 1] = sample;
    else list.push(sample);
    if (list.length > this.#maxSamples) list.splice(0, list.length - this.#maxSamples);
  }

  series(churchId: string, deviceCode: string): readonly DelaySample[] {
    return this.#series.get(this.#key(churchId, deviceCode)) ?? [];
  }

  summary(churchId: string, deviceCode: string): DelaySummary | null {
    const list = this.series(churchId, deviceCode);
    if (list.length === 0) return null;
    let sum = 0;
    let max = 0;
    for (const s of list) {
      sum += s.deliveryMs;
      max = Math.max(max, s.deliveryMs);
    }
    return { samples: list.length, avgDeliveryMs: Math.round(sum / list.length), maxDeliveryMs: max };
  }

  /** Forgets a church's series (the service ended). */
  clear(churchId: string): void {
    const prefix = `${churchId}\u0000`;
    for (const key of [...this.#series.keys()]) if (key.startsWith(prefix)) this.#series.delete(key);
  }
}

/**
 * "Repară întârzierea": what to do about a delay the team says is too high,
 * from the three parts it is made of. Each part has its own remedy:
 *   - `jump` — translated audio is queued: drop it and play from the live edge;
 *   - `restart` — the engine itself has become slow: a fresh session;
 *   - `reconnect` — the trip to this phone or its buffer is long: the phone
 *     reconnects, which empties its playout buffer.
 * When no part stands out, the cheap remedies are applied together, so one tap
 * always does something.
 */
export type DelayFix = 'jump' | 'restart' | 'reconnect';

export const FIX_LIMITS = { queuedMs: 1500, engineMs: 5000, deliveryMs: 2500 } as const;

export function planDelayFix(parts: { engineDown?: boolean; queuedMs: number | null; engineMs: number | null; deliveryMs: number | null; hasDevice: boolean }): DelayFix[] {
  const fixes: DelayFix[] = [];
  // A language whose engine is not running (a failed restart): start it again.
  if (parts.engineDown === true) fixes.push('restart');
  if (parts.queuedMs !== null && parts.queuedMs > FIX_LIMITS.queuedMs) fixes.push('jump');
  if (parts.engineDown !== true && parts.engineMs !== null && parts.engineMs > FIX_LIMITS.engineMs) fixes.push('restart');
  if (parts.hasDevice && parts.deliveryMs !== null && parts.deliveryMs > FIX_LIMITS.deliveryMs) fixes.push('reconnect');
  if (fixes.length > 0) return fixes;
  return parts.hasDevice ? ['jump', 'reconnect'] : ['jump'];
}
