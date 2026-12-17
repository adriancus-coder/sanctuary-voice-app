/**
 * Team accounts. An account belongs to exactly one church and has a role:
 * `owner` (full control, including the team and settings), `operator` (runs
 * services) or `guest` (looks, changes nothing; people made at their first
 * church-account sign-in start here until an owner gives them a role). The first account of a church is its owner, created at first run.
 * Listeners are never accounts.
 */
import type { DB } from '../db/db.ts';
import { conflict } from '../errors.ts';
import { newId, nowIso } from '../ids.ts';
import { normaliseEmail } from './tokens.ts';

export type Role = 'owner' | 'operator' | 'guest';

export interface Account {
  readonly id: string;
  readonly churchId: string;
  readonly email: string;
  readonly displayName: string;
  readonly role: Role;
  readonly hasPassword: boolean;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly disabledAt: string | null;
  /** The person at the account service this team member is linked to, or null before the first account sign-in. */
  readonly accountSub: string | null;
  /** When the member was made by their first church-account sign-in, or null (first run, invitation). */
  readonly joinedViaAccountAt: string | null;
  /** Made by the account sign-in and not yet looked at by an owner. */
  readonly newcomer: boolean;
  /**
   * ROLES-SIMPLE: the role the church account asks for but that is not applied,
   * because it would leave the church without an owner; null when none.
   */
  readonly roleKeptWanted: Role | null;
}

interface AccountRow {
  id: string;
  church_id: string;
  email: string;
  email_lower: string;
  display_name: string;
  role: Role;
  password_hash: string | null;
  created_at: string;
  updated_at: string;
  disabled_at: string | null;
  account_sub: string | null;
  joined_via_account_at: string | null;
  newcomer_seen_at: string | null;
  role_kept_wanted: Role | null;
}

const toAccount = (r: AccountRow): Account => ({
  id: r.id,
  churchId: r.church_id,
  email: r.email,
  displayName: r.display_name,
  role: r.role,
  hasPassword: r.password_hash !== null,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  disabledAt: r.disabled_at,
  accountSub: r.account_sub,
  joinedViaAccountAt: r.joined_via_account_at,
  newcomer: r.joined_via_account_at !== null && r.newcomer_seen_at === null,
  roleKeptWanted: r.role_kept_wanted,
});

export class AccountStore {
  readonly #db: DB;
  constructor(db: DB) {
    this.#db = db;
  }

  create(input: { churchId: string; email: string; displayName: string; role: Role; passwordHash?: string | null }): Account {
    const email = input.email.trim();
    const emailLower = normaliseEmail(email);
    if (this.getByEmail(emailLower)) throw conflict('An account with that email already exists.', 'email_taken');
    const now = nowIso();
    const id = newId('acc');
    this.#db
      .prepare(
        `INSERT INTO account (id, church_id, email, email_lower, display_name, role, password_hash, created_at, updated_at)
         VALUES (@id, @churchId, @email, @emailLower, @displayName, @role, @passwordHash, @now, @now)`,
      )
      .run({ id, churchId: input.churchId, email, emailLower, displayName: input.displayName.trim(), role: input.role, passwordHash: input.passwordHash ?? null, now });
    const created = this.getById(id);
    if (!created) throw new Error('account insert failed');
    return created;
  }

  getById(id: string): Account | undefined {
    const row = this.#db.prepare('SELECT * FROM account WHERE id = ?').get(id) as AccountRow | undefined;
    return row ? toAccount(row) : undefined;
  }

  getByEmail(email: string): Account | undefined {
    const row = this.#db.prepare('SELECT * FROM account WHERE email_lower = ?').get(normaliseEmail(email)) as AccountRow | undefined;
    return row ? toAccount(row) : undefined;
  }

  /** The team member of one church linked to this person at the account service, or undefined. */
  getInChurchByAccountSub(churchId: string, sub: string): Account | undefined {
    const row = this.#db.prepare('SELECT * FROM account WHERE church_id = ? AND account_sub = ?').get(churchId, sub) as AccountRow | undefined;
    return row ? toAccount(row) : undefined;
  }

  getByAccountSub(sub: string): Account | undefined {
    const row = this.#db.prepare('SELECT * FROM account WHERE account_sub = ?').get(sub) as AccountRow | undefined;
    return row ? toAccount(row) : undefined;
  }

  /**
   * A team member made at their first church-account sign-in: always a
   * guest (looks, changes nothing), no password, linked to the person at once, and
   * marked new for the owners. Never used to change an existing member.
   */
  createFromAccount(input: { churchId: string; email: string; displayName: string; sub: string }): Account {
    return this.#db.transaction((): Account => {
      const created = this.create({ churchId: input.churchId, email: input.email, displayName: input.displayName, role: 'guest' });
      this.#db.prepare('UPDATE account SET account_sub = ?, joined_via_account_at = ? WHERE id = ?').run(input.sub, nowIso(), created.id);
      const linked = this.getById(created.id);
      if (!linked) throw new Error('account insert failed');
      return linked;
    })();
  }

  /** Members of a church made by the account sign-in that no owner has looked at yet, oldest first. */
  listNewcomers(churchId: string): Account[] {
    const rows = this.#db
      .prepare('SELECT * FROM account WHERE church_id = ? AND joined_via_account_at IS NOT NULL AND newcomer_seen_at IS NULL ORDER BY joined_via_account_at ASC')
      .all(churchId) as AccountRow[];
    return rows.map(toAccount);
  }

  /** An owner has seen these newcomers (all of the church's when `ids` is not given). Returns how many. */
  markNewcomersSeen(churchId: string, ids?: readonly string[]): number {
    const now = nowIso();
    if (ids === undefined) {
      return this.#db.prepare('UPDATE account SET newcomer_seen_at = ? WHERE church_id = ? AND joined_via_account_at IS NOT NULL AND newcomer_seen_at IS NULL').run(now, churchId).changes;
    }
    const mark = this.#db.prepare('UPDATE account SET newcomer_seen_at = ? WHERE id = ? AND church_id = ? AND joined_via_account_at IS NOT NULL AND newcomer_seen_at IS NULL');
    return this.#db.transaction(() => ids.reduce((n, id) => n + mark.run(now, id, churchId).changes, 0))();
  }

  /** Links a team member to the account service's person, once (the first account sign-in). */
  linkAccountSub(id: string, sub: string): Account {
    this.#db.prepare('UPDATE account SET account_sub = ?, updated_at = ? WHERE id = ? AND account_sub IS NULL').run(sub, nowIso(), id);
    const a = this.getById(id);
    if (a?.accountSub !== sub) throw conflict('That account is already linked to another person.', 'already_linked');
    return a;
  }

  /**
   * Keeps the name and email in step with the account service. The email moves
   * only when no other team member has it (it is unique here too).
   */
  updateFromAccount(id: string, input: { displayName?: string; email?: string }): Account {
    const current = this.getById(id);
    if (!current) throw conflict('That account no longer exists.', 'not_found');
    const name = input.displayName?.trim();
    if (name !== undefined && name.length > 0 && name !== current.displayName) {
      this.#db.prepare('UPDATE account SET display_name = ?, updated_at = ? WHERE id = ?').run(name.slice(0, 80), nowIso(), id);
    }
    const email = input.email?.trim();
    if (email !== undefined && email.length > 0 && normaliseEmail(email) !== normaliseEmail(current.email)) {
      const taken = this.getByEmail(email);
      if (!taken) this.#db.prepare('UPDATE account SET email = ?, email_lower = ?, updated_at = ? WHERE id = ?').run(email, normaliseEmail(email), nowIso(), id);
    }
    return this.getById(id) ?? current;
  }

  /** The stored password hash, for verification only (never surfaced on Account). */
  passwordHashOf(id: string): string | null {
    const row = this.#db.prepare('SELECT password_hash FROM account WHERE id = ?').get(id) as { password_hash: string | null } | undefined;
    return row?.password_hash ?? null;
  }

  listByChurch(churchId: string): Account[] {
    const rows = this.#db.prepare('SELECT * FROM account WHERE church_id = ? ORDER BY created_at ASC').all(churchId) as AccountRow[];
    return rows.map(toAccount);
  }

  countOwners(churchId: string): number {
    const row = this.#db.prepare("SELECT COUNT(*) AS n FROM account WHERE church_id = ? AND role = 'owner' AND disabled_at IS NULL").get(churchId) as { n: number };
    return row.n;
  }

  setPassword(id: string, passwordHash: string | null): void {
    this.#db.prepare('UPDATE account SET password_hash = ?, updated_at = ? WHERE id = ?').run(passwordHash, nowIso(), id);
  }

  setRole(id: string, role: Role): Account {
    this.#db.prepare('UPDATE account SET role = ?, updated_at = ? WHERE id = ?').run(role, nowIso(), id);
    const a = this.getById(id);
    if (!a) throw conflict('That account no longer exists.', 'not_found');
    return a;
  }

  /** Notes (or clears, with null) the role the church account asks for that is kept back to leave the church an owner. */
  setRoleKept(id: string, wanted: Role | null): Account {
    const current = this.getById(id);
    if (!current) throw conflict('That account no longer exists.', 'not_found');
    if (current.roleKeptWanted !== wanted) {
      this.#db.prepare('UPDATE account SET role_kept_wanted = ?, role_kept_at = ? WHERE id = ?').run(wanted, wanted === null ? null : nowIso(), id);
    }
    return this.getById(id) ?? current;
  }

  setDisabled(id: string, disabled: boolean): Account {
    this.#db.prepare('UPDATE account SET disabled_at = ?, updated_at = ? WHERE id = ?').run(disabled ? nowIso() : null, nowIso(), id);
    const a = this.getById(id);
    if (!a) throw conflict('That account no longer exists.', 'not_found');
    return a;
  }

  rename(id: string, displayName: string): Account {
    this.#db.prepare('UPDATE account SET display_name = ?, updated_at = ? WHERE id = ?').run(displayName.trim(), nowIso(), id);
    const a = this.getById(id);
    if (!a) throw conflict('That account no longer exists.', 'not_found');
    return a;
  }
}
