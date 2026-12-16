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
  /** Set when the session was started through the account service (single sign-on). */
  readonly accountSub: string | null;
}

/** What the account service gave a session: who, its session there, and the tokens. */
export interface AccountTokens {
  readonly sub: string;
  readonly sid: string | null;
  readonly idToken: string;
  readonly refreshToken: string | null;
}

/** A session started through the account service, as the background refresh sees it. */
export interface AccountSession {
  readonly id: string;
  readonly accountId: string;
  readonly sub: string;
  readonly sid: string | null;
  readonly refreshToken: string | null;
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
  account_sub: string | null;
  account_sid: string | null;
  id_token: string | null;
  refresh_token: string | null;
  refreshed_at: string | null;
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
  accountSub: r.account_sub,
});

export class SessionStore {
  readonly #db: DB;
  constructor(db: DB) {
    this.#db = db;
  }

  /** Creates a session and returns the raw token (the only time it exists). */
  create(input: { accountId: string; userAgent?: string | null; ip?: string | null; now?: Date; account?: AccountTokens }): { token: string; session: Session } {
    const now = input.now ?? new Date();
    const nowStr = now.toISOString();
    const expires = new Date(now.getTime() + SESSION_TTL_MS).toISOString();
    const { token, hash } = issueToken(32);
    const id = newId('ses');
    this.#db
      .prepare(
        `INSERT INTO session (id, account_id, token_hash, created_at, expires_at, last_seen_at, user_agent, ip,
                              account_sub, account_sid, id_token, refresh_token, refreshed_at)
         VALUES (@id, @accountId, @hash, @nowStr, @expires, @nowStr, @ua, @ip, @sub, @sid, @idToken, @refreshToken, @refreshedAt)`,
      )
      .run({
        id,
        accountId: input.accountId,
        hash,
        nowStr,
        expires,
        ua: input.userAgent ?? null,
        ip: input.ip ?? null,
        sub: input.account?.sub ?? null,
        sid: input.account?.sid ?? null,
        idToken: input.account?.idToken ?? null,
        refreshToken: input.account?.refreshToken ?? null,
        refreshedAt: input.account ? nowStr : null,
      });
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

  /** The ID token kept for a session started through the account service (for the sign-out), or null. */
  idTokenOf(token: string): string | null {
    const row = this.#db.prepare('SELECT id_token FROM session WHERE token_hash = ?').get(hashToken(token)) as { id_token: string | null } | undefined;
    return row?.id_token ?? null;
  }

  /**
   * Ends sessions on a back-channel logout: with a `sid`, the one started in
   * that provider session (and, when `sub` is given too, only for that
   * person); without one, every session of that `sub`. Returns how many ended.
   */
  revokeForLogout(sub: string | null, sid: string | null): number {
    const now = nowIso();
    if (sid !== null) {
      const info =
        sub === null
          ? this.#db.prepare('UPDATE session SET revoked_at = ? WHERE account_sid = ? AND revoked_at IS NULL').run(now, sid)
          : this.#db.prepare('UPDATE session SET revoked_at = ? WHERE account_sub = ? AND account_sid = ? AND revoked_at IS NULL').run(now, sub, sid);
      return info.changes;
    }
    if (sub === null) return 0;
    return this.#db.prepare('UPDATE session SET revoked_at = ? WHERE account_sub = ? AND revoked_at IS NULL').run(now, sub).changes;
  }

  revokeById(id: string): void {
    this.#db.prepare('UPDATE session SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL').run(nowIso(), id);
  }

  /** Live account-service sessions whose access was last read before `before`: the background refresh's work list. */
  dueForRefresh(before: Date, now: Date = new Date()): AccountSession[] {
    const rows = this.#db
      .prepare(
        `SELECT id, account_id, account_sub, account_sid, refresh_token FROM session
         WHERE account_sub IS NOT NULL AND revoked_at IS NULL AND expires_at > ? AND (refreshed_at IS NULL OR refreshed_at < ?)
         ORDER BY refreshed_at ASC`,
      )
      .all(now.toISOString(), before.toISOString()) as { id: string; account_id: string; account_sub: string; account_sid: string | null; refresh_token: string | null }[];
    return rows.map((r) => ({ id: r.id, accountId: r.account_id, sub: r.account_sub, sid: r.account_sid, refreshToken: r.refresh_token }));
  }

  /** After a refresh: the newest tokens (refresh tokens rotate), and when. */
  saveRefreshed(id: string, tokens: { idToken: string | null; refreshToken: string | null }, now: Date = new Date()): void {
    this.#db
      .prepare('UPDATE session SET id_token = COALESCE(?, id_token), refresh_token = COALESCE(?, refresh_token), refreshed_at = ? WHERE id = ?')
      .run(tokens.idToken, tokens.refreshToken, now.toISOString(), id);
  }

  /** A refresh that could not reach the account service: try again at the next round, not before. */
  markRefreshTried(id: string, now: Date = new Date()): void {
    this.#db.prepare('UPDATE session SET refreshed_at = ? WHERE id = ?').run(now.toISOString(), id);
  }

  /** Housekeeping: delete sessions that are long expired. */
  purgeExpired(now: Date = new Date()): number {
    const info = this.#db.prepare('DELETE FROM session WHERE expires_at < ?').run(now.toISOString());
    return info.changes;
  }
}
