/**
 * Operator-stage persistence: blocked devices, per-device history across
 * services, and a church's own quick-signal list. All church-scoped.
 */
import type { DB } from '../db/db.ts';
import { newId, nowIso } from '../ids.ts';
import { DEFAULT_SIGNALS, type SignalDef } from './signals.ts';

export class BlockedDeviceStore {
  readonly #db: DB;
  constructor(db: DB) {
    this.#db = db;
  }
  isBlocked(churchId: string, code: string): boolean {
    const row = this.#db.prepare('SELECT 1 AS n FROM blocked_device WHERE church_id = ? AND code = ?').get(churchId, code);
    return row !== undefined;
  }
  block(churchId: string, code: string): void {
    this.#db.prepare('INSERT INTO blocked_device (church_id, code, created_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING').run(churchId, code, nowIso());
  }
  unblock(churchId: string, code: string): void {
    this.#db.prepare('DELETE FROM blocked_device WHERE church_id = ? AND code = ?').run(churchId, code);
  }
  list(churchId: string): string[] {
    const rows = this.#db.prepare('SELECT code FROM blocked_device WHERE church_id = ? ORDER BY created_at').all(churchId) as { code: string }[];
    return rows.map((r) => r.code);
  }
}

export interface DeviceHistory {
  readonly code: string;
  readonly name: string | null;
  readonly lastLanguage: string | null;
  readonly firstSeenAt: string;
  readonly lastSeenAt: string;
  readonly services: number;
}
interface HistoryRow {
  code: string;
  name: string | null;
  last_language: string | null;
  first_seen_at: string;
  last_seen_at: string;
  services: number;
}

export class DeviceHistoryStore {
  readonly #db: DB;
  constructor(db: DB) {
    this.#db = db;
  }
  /** Records a device joining a service: new row, or bumps last-seen and the service count. */
  touch(churchId: string, code: string, opts: { name?: string | null; language?: string | null; newService?: boolean } = {}): void {
    const now = nowIso();
    const existing = this.get(churchId, code);
    if (!existing) {
      this.#db
        .prepare('INSERT INTO device_history (church_id, code, name, last_language, first_seen_at, last_seen_at, services) VALUES (?, ?, ?, ?, ?, ?, 1)')
        .run(churchId, code, opts.name ?? null, opts.language ?? null, now, now);
      return;
    }
    this.#db
      .prepare('UPDATE device_history SET name = COALESCE(?, name), last_language = COALESCE(?, last_language), last_seen_at = ?, services = services + ? WHERE church_id = ? AND code = ?')
      .run(opts.name ?? null, opts.language ?? null, now, opts.newService ? 1 : 0, churchId, code);
  }
  /** Sets or clears the team's own label for a device; creates its row if needed. */
  setName(churchId: string, code: string, name: string | null): void {
    if (!this.get(churchId, code)) this.touch(churchId, code);
    this.#db.prepare('UPDATE device_history SET name = ? WHERE church_id = ? AND code = ?').run(name, churchId, code);
  }
  /** Forgets devices not seen since `before` (diagnostics are kept 30 days). Returns how many. */
  prune(before: string): number {
    return this.#db.prepare('DELETE FROM device_history WHERE last_seen_at < ?').run(before).changes;
  }
  get(churchId: string, code: string): DeviceHistory | undefined {
    const r = this.#db.prepare('SELECT code, name, last_language, first_seen_at, last_seen_at, services FROM device_history WHERE church_id = ? AND code = ?').get(churchId, code) as HistoryRow | undefined;
    if (!r) return undefined;
    return { code: r.code, name: r.name, lastLanguage: r.last_language, firstSeenAt: r.first_seen_at, lastSeenAt: r.last_seen_at, services: r.services };
  }
  list(churchId: string): DeviceHistory[] {
    const rows = this.#db.prepare('SELECT code, name, last_language, first_seen_at, last_seen_at, services FROM device_history WHERE church_id = ? ORDER BY last_seen_at DESC').all(churchId) as HistoryRow[];
    return rows.map((r) => ({ code: r.code, name: r.name, lastLanguage: r.last_language, firstSeenAt: r.first_seen_at, lastSeenAt: r.last_seen_at, services: r.services }));
  }
}

interface SignalRow {
  id: string;
  translations: string;
}

export class ChurchSignalStore {
  readonly #db: DB;
  constructor(db: DB) {
    this.#db = db;
  }
  /** The church's own list if it set one, otherwise the built-in defaults. */
  list(churchId: string): SignalDef[] {
    const rows = this.#db.prepare('SELECT id, translations FROM church_signal WHERE church_id = ? ORDER BY position').all(churchId) as SignalRow[];
    if (rows.length === 0) return [...DEFAULT_SIGNALS];
    return rows.map((r) => ({ id: r.id, translations: JSON.parse(r.translations) as Record<string, string> }));
  }
  get(churchId: string, id: string): SignalDef | undefined {
    return this.list(churchId).find((s) => s.id === id);
  }
  set(churchId: string, signals: readonly SignalDef[]): void {
    const now = nowIso();
    const tx = this.#db.transaction(() => {
      this.#db.prepare('DELETE FROM church_signal WHERE church_id = ?').run(churchId);
      const insert = this.#db.prepare('INSERT INTO church_signal (church_id, id, position, translations, created_at) VALUES (?, ?, ?, ?, ?)');
      signals.forEach((s, i) => {
        insert.run(churchId, s.id, i, JSON.stringify(s.translations), now);
      });
    });
    tx();
  }
}

/** What the operator could see about one visit of one device. */
export interface ListenerDiagnostic {
  readonly connectedAt: string;
  readonly disconnectedAt: string;
  readonly language: string | null;
  readonly device: string | null;
  readonly status: string;
  readonly problem: boolean;
  readonly weak: boolean;
  readonly delaySamples: number;
  readonly avgDeliveryMs: number | null;
  readonly maxDeliveryMs: number | null;
}
interface DiagnosticRow {
  connected_at: string;
  disconnected_at: string;
  language: string | null;
  device: string | null;
  status: string;
  problem: number;
  weak: number;
  delay_samples: number;
  avg_delivery_ms: number | null;
  max_delivery_ms: number | null;
}

export const DIAGNOSTIC_RETENTION_DAYS = 30;

/** Listener diagnostics, one row per visit, kept for 30 days. */
export class DiagnosticStore {
  readonly #db: DB;
  constructor(db: DB) {
    this.#db = db;
  }
  record(churchId: string, code: string, d: ListenerDiagnostic): void {
    this.#db
      .prepare(
        `INSERT INTO listener_diagnostic (id, church_id, code, connected_at, disconnected_at, language, device, status, problem, weak, delay_samples, avg_delivery_ms, max_delivery_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(newId('diag'), churchId, code, d.connectedAt, d.disconnectedAt, d.language, d.device, d.status, d.problem ? 1 : 0, d.weak ? 1 : 0, d.delaySamples, d.avgDeliveryMs, d.maxDeliveryMs);
  }
  /** A device's recent visits, newest first. */
  list(churchId: string, code: string, limit = 20): ListenerDiagnostic[] {
    const rows = this.#db
      .prepare(
        `SELECT connected_at, disconnected_at, language, device, status, problem, weak, delay_samples, avg_delivery_ms, max_delivery_ms
         FROM listener_diagnostic WHERE church_id = ? AND code = ? ORDER BY disconnected_at DESC LIMIT ?`,
      )
      .all(churchId, code, limit) as DiagnosticRow[];
    return rows.map((r) => ({
      connectedAt: r.connected_at,
      disconnectedAt: r.disconnected_at,
      language: r.language,
      device: r.device,
      status: r.status,
      problem: r.problem === 1,
      weak: r.weak === 1,
      delaySamples: r.delay_samples,
      avgDeliveryMs: r.avg_delivery_ms,
      maxDeliveryMs: r.max_delivery_ms,
    }));
  }
  /** Deletes rows older than `before`. Returns how many. */
  prune(before: string): number {
    return this.#db.prepare('DELETE FROM listener_diagnostic WHERE disconnected_at < ?').run(before).changes;
  }
}

/** Deletes listener diagnostics and device history older than the retention period. */
export function pruneListenerData(stores: { diagnostics: DiagnosticStore; deviceHistory: DeviceHistoryStore }, now: Date = new Date()): { diagnostics: number; devices: number } {
  const before = nowIso(new Date(now.getTime() - DIAGNOSTIC_RETENTION_DAYS * 24 * 60 * 60 * 1000));
  return { diagnostics: stores.diagnostics.prune(before), devices: stores.deviceHistory.prune(before) };
}
