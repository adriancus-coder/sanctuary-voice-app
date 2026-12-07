/**
 * Transient WebAuthn challenges. A registration or authentication ceremony
 * issues a challenge, kept server-side and referenced by a short id stored in a
 * cookie, so the verify step binds to the exact challenge that was issued.
 * Challenges are single-use and expire in minutes.
 */
import type { DB } from '../db/db.ts';
import { newId } from '../ids.ts';

export const CHALLENGE_TTL_MS = 5 * 60 * 1000;

export type ChallengeKind = 'register' | 'authenticate';

export interface Challenge {
  readonly id: string;
  readonly kind: ChallengeKind;
  readonly accountId: string | null;
  readonly challenge: string;
}

export class ChallengeStore {
  readonly #db: DB;
  constructor(db: DB) {
    this.#db = db;
  }

  create(input: { kind: ChallengeKind; accountId?: string | null; challenge: string; now?: Date }): string {
    const now = input.now ?? new Date();
    const id = newId('wac');
    const expires = new Date(now.getTime() + CHALLENGE_TTL_MS).toISOString();
    this.#db
      .prepare('INSERT INTO webauthn_challenge (id, kind, account_id, challenge, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, input.kind, input.accountId ?? null, input.challenge, now.toISOString(), expires);
    return id;
  }

  /** Reads and deletes a challenge (single use). Returns undefined if missing/expired. */
  consume(id: string, now: Date = new Date()): Challenge | undefined {
    const row = this.#db.prepare('SELECT * FROM webauthn_challenge WHERE id = ?').get(id) as
      | { id: string; kind: ChallengeKind; account_id: string | null; challenge: string; expires_at: string }
      | undefined;
    if (!row) return undefined;
    this.#db.prepare('DELETE FROM webauthn_challenge WHERE id = ?').run(id);
    if (new Date(row.expires_at).getTime() <= now.getTime()) return undefined;
    return { id: row.id, kind: row.kind, accountId: row.account_id, challenge: row.challenge };
  }

  purgeExpired(now: Date = new Date()): number {
    return this.#db.prepare('DELETE FROM webauthn_challenge WHERE expires_at < ?').run(now.toISOString()).changes;
  }
}
