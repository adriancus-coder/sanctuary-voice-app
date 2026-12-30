/**
 * What the bridge to the worship app keeps on disk: one-time codes, the church
 * pairing and each event's connection. Only SHA-256 hashes of codes and tokens
 * are stored — the worship app's server holds the values.
 */
import { randomInt } from 'node:crypto';
import type { DB } from '../db/db.ts';
import { newId, nowIso } from '../ids.ts';
import { hashToken, issueToken } from '../auth/tokens.ts';
import { upcomingPrograms, type Program } from '../../lib/program.ts';

/** The worship app accepts 6–8 characters from this alphabet (no 0/1/I/L/O). */
export const BRIDGE_CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const CODE_LENGTH = 6;
export const CODE_TTL_MS = 10 * 60_000;
export const BRIDGE_TOKEN_TTL_MS = 12 * 60 * 60_000;

export type BridgeCodeKind = 'pair' | 'connect';
export type CodeFailure = 'invalid_code' | 'code_used' | 'code_expired';

export interface Pairing {
  readonly id: string;
  readonly churchId: string;
  readonly worshipName: string;
  readonly createdAt: string;
  readonly lastSeenAt: string | null;
}
export interface BridgeConnection {
  readonly id: string;
  readonly churchId: string;
  readonly pairingId: string | null;
  readonly eventName: string;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly lastSeenAt: string | null;
}

interface PairingRow {
  id: string;
  church_id: string;
  worship_name: string;
  created_at: string;
  last_seen_at: string | null;
}
interface TokenRow {
  id: string;
  church_id: string;
  pairing_id: string | null;
  event_name: string;
  created_at: string;
  expires_at: string;
  last_seen_at: string | null;
}

const toPairing = (r: PairingRow): Pairing => ({ id: r.id, churchId: r.church_id, worshipName: r.worship_name, createdAt: r.created_at, lastSeenAt: r.last_seen_at });
const toConnection = (r: TokenRow): BridgeConnection => ({
  id: r.id,
  churchId: r.church_id,
  pairingId: r.pairing_id,
  eventName: r.event_name,
  createdAt: r.created_at,
  expiresAt: r.expires_at,
  lastSeenAt: r.last_seen_at,
});

export function normaliseBridgeCode(input: unknown): string | null {
  const code = typeof input === 'string' ? input.trim().toUpperCase() : '';
  return new RegExp(`^[${BRIDGE_CODE_ALPHABET}]{6,8}$`).test(code) ? code : null;
}

export class BridgeStore {
  readonly #db: DB;
  readonly #now: () => number;
  constructor(db: DB, now: () => number = Date.now) {
    this.#db = db;
    this.#now = now;
  }

  #iso(offsetMs = 0): string {
    return nowIso(new Date(this.#now() + offsetMs));
  }

  // ── One-time codes ───────────────────────────────────────────────────────
  /** A fresh code; any earlier unused code of the same kind for this church stops working. */
  createCode(churchId: string, kind: BridgeCodeKind): { code: string; expiresAt: string } {
    let code = '';
    for (let i = 0; i < CODE_LENGTH; i++) code += BRIDGE_CODE_ALPHABET.charAt(randomInt(BRIDGE_CODE_ALPHABET.length));
    const expiresAt = this.#iso(CODE_TTL_MS);
    this.#db.prepare('DELETE FROM bridge_code WHERE church_id = ? AND kind = ? AND used_at IS NULL').run(churchId, kind);
    this.#db
      .prepare('INSERT INTO bridge_code (code_hash, church_id, kind, created_at, expires_at) VALUES (?, ?, ?, ?, ?)')
      .run(hashToken(code), churchId, kind, this.#iso(), expiresAt);
    return { code, expiresAt };
  }

  /** Uses a code once. Says why when it cannot be used. */
  consumeCode(input: unknown, kind: BridgeCodeKind): { churchId: string } | CodeFailure {
    const code = normaliseBridgeCode(input);
    if (code === null) return 'invalid_code';
    const row = this.#db.prepare('SELECT church_id, expires_at, used_at FROM bridge_code WHERE code_hash = ? AND kind = ?').get(hashToken(code), kind) as
      | { church_id: string; expires_at: string; used_at: string | null }
      | undefined;
    if (!row) return 'invalid_code';
    if (row.used_at !== null) return 'code_used';
    if (row.expires_at <= this.#iso()) return 'code_expired';
    this.#db.prepare('UPDATE bridge_code SET used_at = ? WHERE code_hash = ?').run(this.#iso(), hashToken(code));
    return { churchId: row.church_id };
  }

  // ── Church pairing ───────────────────────────────────────────────────────
  createPairing(churchId: string, worshipName: string): { pairing: Pairing; token: string } {
    const issued = issueToken();
    const id = newId('bp');
    this.#db
      .prepare('INSERT INTO bridge_pairing (id, church_id, token_hash, worship_name, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(id, churchId, issued.hash, worshipName.slice(0, 120), this.#iso());
    const pairing = this.pairing(id);
    if (!pairing) throw new Error('pairing was not stored');
    return { pairing, token: issued.token };
  }

  pairing(id: string): Pairing | undefined {
    const row = this.#db.prepare('SELECT id, church_id, worship_name, created_at, last_seen_at FROM bridge_pairing WHERE id = ? AND revoked_at IS NULL').get(id) as PairingRow | undefined;
    return row ? toPairing(row) : undefined;
  }

  pairingByToken(token: string): Pairing | undefined {
    const row = this.#db
      .prepare('SELECT id, church_id, worship_name, created_at, last_seen_at FROM bridge_pairing WHERE token_hash = ? AND revoked_at IS NULL')
      .get(hashToken(token)) as PairingRow | undefined;
    if (!row) return undefined;
    this.#db.prepare('UPDATE bridge_pairing SET last_seen_at = ? WHERE id = ?').run(this.#iso(), row.id);
    return toPairing(row);
  }

  pairings(churchId: string): Pairing[] {
    const rows = this.#db
      .prepare('SELECT id, church_id, worship_name, created_at, last_seen_at FROM bridge_pairing WHERE church_id = ? AND revoked_at IS NULL ORDER BY created_at')
      .all(churchId) as PairingRow[];
    return rows.map(toPairing);
  }

  // ── The coming programs (NEXT-PROGRAM) ───────────────────────────────────
  /** What the worship app sent replaces what it sent before; an empty list shows nothing. */
  setPrograms(pairingId: string, programs: readonly Program[]): void {
    this.#db.prepare('UPDATE bridge_pairing SET programs = ? WHERE id = ? AND revoked_at IS NULL').run(programs.length > 0 ? JSON.stringify(programs) : null, pairingId);
  }

  /** The church's coming programs, the soonest first; the ones that have passed are left out. */
  programs(churchId: string, limit: number): Program[] {
    const rows = this.#db
      .prepare('SELECT programs FROM bridge_pairing WHERE church_id = ? AND revoked_at IS NULL AND programs IS NOT NULL')
      .all(churchId) as { programs: string }[];
    return upcomingPrograms(
      rows.flatMap((r) => JSON.parse(r.programs) as Program[]),
      this.#now(),
    ).slice(0, limit);
  }

  /** Ends a pairing and every event connection made through it. Returns those connections' ids. */
  revokePairing(churchId: string, id: string): string[] {
    const now = this.#iso();
    const done = this.#db.prepare('UPDATE bridge_pairing SET revoked_at = ? WHERE id = ? AND church_id = ? AND revoked_at IS NULL').run(now, id, churchId);
    if (done.changes === 0) return [];
    const rows = this.#db.prepare('SELECT id FROM bridge_token WHERE pairing_id = ? AND revoked_at IS NULL').all(id) as { id: string }[];
    this.#db.prepare('UPDATE bridge_token SET revoked_at = ? WHERE pairing_id = ? AND revoked_at IS NULL').run(now, id);
    return rows.map((r) => r.id);
  }

  /**
   * The worship app unpaired from its side: the pairing ends, but event
   * connections already open keep working until their own token ends.
   */
  releasePairing(churchId: string, id: string): void {
    this.#db.prepare('UPDATE bridge_token SET pairing_id = NULL WHERE pairing_id = ? AND church_id = ?').run(id, churchId);
    this.revokePairing(churchId, id);
  }

  // ── Event connections ────────────────────────────────────────────────────
  createConnection(churchId: string, pairingId: string | null, eventName: string): { connection: BridgeConnection; token: string; expiresAtMs: number } {
    const issued = issueToken();
    const id = newId('bt');
    const expiresAtMs = this.#now() + BRIDGE_TOKEN_TTL_MS;
    this.#db
      .prepare('INSERT INTO bridge_token (id, church_id, pairing_id, token_hash, event_name, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, churchId, pairingId, issued.hash, eventName.slice(0, 160), this.#iso(), nowIso(new Date(expiresAtMs)));
    const connection = this.connection(id);
    if (!connection) throw new Error('connection was not stored');
    return { connection, token: issued.token, expiresAtMs };
  }

  connection(id: string): BridgeConnection | undefined {
    const row = this.#db
      .prepare('SELECT id, church_id, pairing_id, event_name, created_at, expires_at, last_seen_at FROM bridge_token WHERE id = ? AND revoked_at IS NULL AND expires_at > ?')
      .get(id, this.#iso()) as TokenRow | undefined;
    return row ? toConnection(row) : undefined;
  }

  /** The live connection a token belongs to: not revoked, not expired. */
  connectionByToken(token: string): BridgeConnection | undefined {
    const row = this.#db
      .prepare('SELECT id, church_id, pairing_id, event_name, created_at, expires_at, last_seen_at FROM bridge_token WHERE token_hash = ? AND revoked_at IS NULL AND expires_at > ?')
      .get(hashToken(token), this.#iso()) as TokenRow | undefined;
    return row ? toConnection(row) : undefined;
  }

  touchConnection(id: string): void {
    this.#db.prepare('UPDATE bridge_token SET last_seen_at = ? WHERE id = ?').run(this.#iso(), id);
  }

  connections(churchId: string): BridgeConnection[] {
    const rows = this.#db
      .prepare('SELECT id, church_id, pairing_id, event_name, created_at, expires_at, last_seen_at FROM bridge_token WHERE church_id = ? AND revoked_at IS NULL AND expires_at > ? ORDER BY created_at')
      .all(churchId, this.#iso()) as TokenRow[];
    return rows.map(toConnection);
  }

  revokeConnection(churchId: string, id: string): boolean {
    return this.#db.prepare('UPDATE bridge_token SET revoked_at = ? WHERE id = ? AND church_id = ? AND revoked_at IS NULL').run(this.#iso(), id, churchId).changes > 0;
  }

  /** Housekeeping: codes and connections that ended more than a day ago. */
  prune(): void {
    const dayAgo = this.#iso(-24 * 60 * 60_000);
    this.#db.prepare('DELETE FROM bridge_code WHERE expires_at < ?').run(dayAgo);
    this.#db.prepare('DELETE FROM bridge_token WHERE expires_at < ? OR (revoked_at IS NOT NULL AND revoked_at < ?)').run(dayAgo, dayAgo);
    this.#db.prepare('DELETE FROM bridge_pairing WHERE revoked_at IS NOT NULL AND revoked_at < ?').run(dayAgo);
  }
}
