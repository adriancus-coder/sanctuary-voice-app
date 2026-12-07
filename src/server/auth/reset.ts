/**
 * Password-reset tokens: one-time, short-lived, hashed at rest. Requesting a
 * reset for an unknown email returns no token (the route still answers the same
 * so account existence is not revealed).
 */
import type { DB } from '../db/db.ts';
import { newId } from '../ids.ts';
import { hashToken, issueToken } from './tokens.ts';

export const RESET_TTL_MS = 60 * 60 * 1000; // one hour

export class PasswordResetStore {
  readonly #db: DB;
  constructor(db: DB) {
    this.#db = db;
  }

  create(accountId: string, now: Date = new Date()): string {
    // Invalidate any outstanding resets for this account first.
    this.#db.prepare('DELETE FROM password_reset WHERE account_id = ? AND used_at IS NULL').run(accountId);
    const { token, hash } = issueToken(32);
    const expires = new Date(now.getTime() + RESET_TTL_MS).toISOString();
    this.#db
      .prepare('INSERT INTO password_reset (id, account_id, token_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?)')
      .run(newId('pwr'), accountId, hash, now.toISOString(), expires);
    return token;
  }

  /** The account id a valid, unused, unexpired reset token belongs to. */
  consume(token: string, now: Date = new Date()): string | undefined {
    const row = this.#db.prepare('SELECT id, account_id, expires_at, used_at FROM password_reset WHERE token_hash = ?').get(hashToken(token)) as
      | { id: string; account_id: string; expires_at: string; used_at: string | null }
      | undefined;
    if (!row) return undefined;
    if (row.used_at !== null) return undefined;
    if (new Date(row.expires_at).getTime() <= now.getTime()) return undefined;
    this.#db.prepare('UPDATE password_reset SET used_at = ? WHERE id = ?').run(now.toISOString(), row.id);
    return row.account_id;
  }
}
