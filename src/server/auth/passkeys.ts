/**
 * Stored WebAuthn passkeys. The cryptographic verification lives in webauthn.ts;
 * this is only persistence: save a verified credential, look one up by its id
 * for authentication, list/rename/remove per account, and bump the signature
 * counter after a successful assertion.
 */
import type { DB } from '../db/db.ts';
import { conflict } from '../errors.ts';
import { newId, nowIso } from '../ids.ts';

export interface Passkey {
  readonly id: string;
  readonly accountId: string;
  readonly credentialId: string;
  readonly counter: number;
  readonly transports: string[];
  readonly deviceType: string | null;
  readonly backedUp: boolean;
  readonly name: string;
  readonly createdAt: string;
  readonly lastUsedAt: string | null;
}

interface PasskeyRow {
  id: string;
  account_id: string;
  credential_id: string;
  public_key: Buffer;
  counter: number;
  transports: string | null;
  device_type: string | null;
  backed_up: number;
  name: string;
  created_at: string;
  last_used_at: string | null;
}

const toPasskey = (r: PasskeyRow): Passkey => ({
  id: r.id,
  accountId: r.account_id,
  credentialId: r.credential_id,
  counter: r.counter,
  transports: r.transports ? (JSON.parse(r.transports) as string[]) : [],
  deviceType: r.device_type,
  backedUp: r.backed_up === 1,
  name: r.name,
  createdAt: r.created_at,
  lastUsedAt: r.last_used_at,
});

export interface StoredCredential {
  readonly credentialId: string;
  readonly publicKey: Uint8Array;
  readonly counter: number;
}

export class PasskeyStore {
  readonly #db: DB;
  constructor(db: DB) {
    this.#db = db;
  }

  save(input: {
    accountId: string;
    credentialId: string;
    publicKey: Uint8Array;
    counter: number;
    transports?: readonly string[];
    deviceType?: string | null;
    backedUp?: boolean;
    name: string;
  }): Passkey {
    const id = newId('pk');
    this.#db
      .prepare(
        `INSERT INTO passkey (id, account_id, credential_id, public_key, counter, transports, device_type, backed_up, name, created_at)
         VALUES (@id, @accountId, @credentialId, @publicKey, @counter, @transports, @deviceType, @backedUp, @name, @now)`,
      )
      .run({
        id,
        accountId: input.accountId,
        credentialId: input.credentialId,
        publicKey: Buffer.from(input.publicKey),
        counter: input.counter,
        transports: input.transports ? JSON.stringify(input.transports) : null,
        deviceType: input.deviceType ?? null,
        backedUp: input.backedUp ? 1 : 0,
        name: input.name.trim() || 'Passkey',
        now: nowIso(),
      });
    const pk = this.getById(id);
    if (!pk) throw new Error('passkey insert failed');
    return pk;
  }

  getById(id: string): Passkey | undefined {
    const row = this.#db.prepare('SELECT * FROM passkey WHERE id = ?').get(id) as PasskeyRow | undefined;
    return row ? toPasskey(row) : undefined;
  }

  /** Looks up a credential by its WebAuthn id, returning the key material for verification. */
  getByCredentialId(credentialId: string): { passkey: Passkey; publicKey: Uint8Array } | undefined {
    const row = this.#db.prepare('SELECT * FROM passkey WHERE credential_id = ?').get(credentialId) as PasskeyRow | undefined;
    if (!row) return undefined;
    return { passkey: toPasskey(row), publicKey: new Uint8Array(row.public_key) };
  }

  listForAccount(accountId: string): Passkey[] {
    const rows = this.#db.prepare('SELECT * FROM passkey WHERE account_id = ? ORDER BY created_at ASC').all(accountId) as PasskeyRow[];
    return rows.map(toPasskey);
  }

  countForAccount(accountId: string): number {
    const row = this.#db.prepare('SELECT COUNT(*) AS n FROM passkey WHERE account_id = ?').get(accountId) as { n: number };
    return row.n;
  }

  updateCounter(id: string, counter: number): void {
    this.#db.prepare('UPDATE passkey SET counter = ?, last_used_at = ? WHERE id = ?').run(counter, nowIso(), id);
  }

  rename(id: string, name: string): Passkey {
    this.#db.prepare('UPDATE passkey SET name = ? WHERE id = ?').run(name.trim() || 'Passkey', id);
    const pk = this.getById(id);
    if (!pk) throw conflict('That passkey no longer exists.', 'not_found');
    return pk;
  }

  remove(id: string): void {
    this.#db.prepare('DELETE FROM passkey WHERE id = ?').run(id);
  }

  removeAllForAccount(accountId: string): number {
    return this.#db.prepare('DELETE FROM passkey WHERE account_id = ?').run(accountId).changes;
  }
}
