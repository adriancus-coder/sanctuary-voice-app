/**
 * Operator-stage persistence: blocked devices, per-device history across
 * services, and a church's own quick-signal list. All church-scoped.
 */
import type { DB } from '../db/db.ts';
import { nowIso } from '../ids.ts';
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
