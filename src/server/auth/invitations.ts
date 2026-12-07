/**
 * Email invitations — the only way (besides first run) a team account is born.
 * The invite carries a role and a one-time token; only the token hash is stored.
 * Accepting it creates the account. At most one pending invite per email exists
 * per church (enforced by a partial unique index).
 */
import type { DB } from '../db/db.ts';
import { conflict } from '../errors.ts';
import type { Role } from './accounts.ts';
import { newId, nowIso } from '../ids.ts';
import { hashToken, issueToken, normaliseEmail } from './tokens.ts';

export const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface Invitation {
  readonly id: string;
  readonly churchId: string;
  readonly email: string;
  readonly role: Role;
  readonly invitedBy: string | null;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly acceptedAt: string | null;
}

interface InvitationRow {
  id: string;
  church_id: string;
  email: string;
  email_lower: string;
  role: Role;
  token_hash: string;
  invited_by: string | null;
  created_at: string;
  expires_at: string;
  accepted_at: string | null;
}

const toInvitation = (r: InvitationRow): Invitation => ({
  id: r.id,
  churchId: r.church_id,
  email: r.email,
  role: r.role,
  invitedBy: r.invited_by,
  createdAt: r.created_at,
  expiresAt: r.expires_at,
  acceptedAt: r.accepted_at,
});

export class InvitationStore {
  readonly #db: DB;
  constructor(db: DB) {
    this.#db = db;
  }

  create(input: { churchId: string; email: string; role: Role; invitedBy: string | null; now?: Date }): { token: string; invitation: Invitation } {
    const now = input.now ?? new Date();
    const email = input.email.trim();
    const emailLower = normaliseEmail(email);
    // Replace any existing pending invite for this email so a re-invite works.
    this.#db.prepare('DELETE FROM invitation WHERE church_id = ? AND email_lower = ? AND accepted_at IS NULL').run(input.churchId, emailLower);
    const { token, hash } = issueToken(32);
    const id = newId('inv');
    const expires = new Date(now.getTime() + INVITATION_TTL_MS).toISOString();
    this.#db
      .prepare(
        `INSERT INTO invitation (id, church_id, email, email_lower, role, token_hash, invited_by, created_at, expires_at)
         VALUES (@id, @churchId, @email, @emailLower, @role, @hash, @invitedBy, @now, @expires)`,
      )
      .run({ id, churchId: input.churchId, email, emailLower, role: input.role, hash, invitedBy: input.invitedBy, now: now.toISOString(), expires });
    const invitation = this.#byId(id);
    if (!invitation) throw new Error('invitation insert failed');
    return { token, invitation };
  }

  #byId(id: string): Invitation | undefined {
    const row = this.#db.prepare('SELECT * FROM invitation WHERE id = ?').get(id) as InvitationRow | undefined;
    return row ? toInvitation(row) : undefined;
  }

  /** The invitation for a raw token if it is still pending and unexpired. */
  findPendingByToken(token: string, now: Date = new Date()): Invitation | undefined {
    const row = this.#db.prepare('SELECT * FROM invitation WHERE token_hash = ?').get(hashToken(token)) as InvitationRow | undefined;
    if (!row) return undefined;
    if (row.accepted_at !== null) return undefined;
    if (new Date(row.expires_at).getTime() <= now.getTime()) return undefined;
    return toInvitation(row);
  }

  markAccepted(id: string): void {
    const info = this.#db.prepare('UPDATE invitation SET accepted_at = ? WHERE id = ? AND accepted_at IS NULL').run(nowIso(), id);
    if (info.changes === 0) throw conflict('That invitation has already been used.', 'invitation_used');
  }

  listPending(churchId: string, now: Date = new Date()): Invitation[] {
    const rows = this.#db
      .prepare('SELECT * FROM invitation WHERE church_id = ? AND accepted_at IS NULL AND expires_at > ? ORDER BY created_at DESC')
      .all(churchId, now.toISOString()) as InvitationRow[];
    return rows.map(toInvitation);
  }

  revoke(id: string, churchId: string): void {
    this.#db.prepare('DELETE FROM invitation WHERE id = ? AND church_id = ? AND accepted_at IS NULL').run(id, churchId);
  }
}
