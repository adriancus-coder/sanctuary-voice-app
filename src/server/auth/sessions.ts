/**
 * Server-side sessions. A session is a random token given to the browser in an
 * httpOnly cookie; only its hash is stored. Sessions are short-lived and
 * revocable — individually (sign out), for a whole account (owner revokes a
 * member), and they expire. `authenticate` validates a presented token and
 * slides the last-seen time.
 */
import type { DB } from '../db/db.ts';
import { newId, nowIso } from '../ids.ts';
import { hashToken, issueToken } from './tokens.ts';

/** Absolute session lifetime. Short, per the brief; the team signs in each service. */
export const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

export interface Session {
  readonly id: string;
  readonly accountId: string;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly lastSeenAt: string;
  readonly userAgent: string | null;
  readonly ip: string | null;
  readonly revokedAt: string | null;
}

interface SessionRow {
  id: string;
  account_id: string;
  token_hash: string;
  created_at: string;
  expires_at: string;
  last_seen_at: string;
  user_agent: string | null;
  ip: string | null;
  revoked_at: string | null;
}

const toSession = (r: SessionRow): Session => ({
  id: r.id,
  accountId: r.account_id,
  createdAt: r.created_at,
  expiresAt: r.expires_at,
  lastSeenAt: r.last_seen_at,
  userAgent: r.user_agent,
  ip: r.ip,
  revokedAt: r.revoked_at,
});

export class SessionStore {
  readonly #db: DB;
  constructor(db: DB) {
    this.#db = db;
  }

  /** Creates a session and returns the raw token (the only time it exists). */
  create(input: { accountId: string; userAgent?: string | null; ip?: string | null; now?: Date }): { token: string; session: Session } {
    const now = input.now ?? new Date();
    const nowStr = now.toISOString();
    const expires = new Date(now.getTime() + SESSION_TTL_MS).toISOString();
    const { token, hash } = issueToken(32);
    const id = newId('ses');
    this.#db
      .prepare(
        `INSERT INTO session (id, account_id, token_hash, created_at, expires_at, last_seen_at, user_agent, ip)
         VALUES (@id, @accountId, @hash, @nowStr, @expires, @nowStr, @ua, @ip)`,
      )
      .run({ id, accountId: input.accountId, hash, nowStr, expires, ua: input.userAgent ?? null, ip: input.ip ?? null });
    const session = this.getById(id);
    if (!session) throw new Error('session insert failed');
    return { token, session };
  }

  getById(id: string): Session | undefined {
    const row = this.#db.prepare('SELECT * FROM session WHERE id = ?').get(id) as SessionRow | undefined;
    return row ? toSession(row) : undefined;
  }

  /** Returns the live session for a token, sliding last-seen; undefined if missing/expired/revoked. */
  authenticate(token: string, now: Date = new Date()): Session | undefined {
    const row = this.#db.prepare('SELECT * FROM session WHERE token_hash = ?').get(hashToken(token)) as SessionRow | undefined;
    if (!row) return undefined;
    if (row.revoked_at !== null) return undefined;
    if (new Date(row.expires_at).getTime() <= now.getTime()) return undefined;
    this.#db.prepare('UPDATE session SET last_seen_at = ? WHERE id = ?').run(now.toISOString(), row.id);
    return toSession({ ...row, last_seen_at: now.toISOString() });
  }

  revokeByToken(token: string): void {
    this.#db.prepare('UPDATE session SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL').run(nowIso(), hashToken(token));
  }

  revokeAllForAccount(accountId: string): number {
    const info = this.#db.prepare('UPDATE session SET revoked_at = ? WHERE account_id = ? AND revoked_at IS NULL').run(nowIso(), accountId);
    return info.changes;
  }

  listForAccount(accountId: string): Session[] {
    const rows = this.#db
      .prepare('SELECT * FROM session WHERE account_id = ? AND revoked_at IS NULL AND expires_at > ? ORDER BY last_seen_at DESC')
      .all(accountId, nowIso()) as SessionRow[];
    return rows.map(toSession);
  }

  /** Housekeeping: delete sessions that are long expired. */
  purgeExpired(now: Date = new Date()): number {
    const info = this.#db.prepare('DELETE FROM session WHERE expires_at < ?').run(now.toISOString());
    return info.changes;
  }
}
