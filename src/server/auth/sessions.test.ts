import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../db/db.ts';
import { ChurchStore } from '../churches/churches.ts';
import { AccountStore } from './accounts.ts';
import { SessionStore, SESSION_TTL_MS } from './sessions.ts';

function setup() {
  const db = openDatabase(':memory:');
  const church = new ChurchStore(db).create({ name: 'Emanuel' });
  const account = new AccountStore(db).create({ churchId: church.id, email: 'a@b.co', displayName: 'A', role: 'owner' });
  return { sessions: new SessionStore(db), accountId: account.id };
}

describe('SessionStore', () => {
  it('authenticates a fresh token and rejects a bad one', () => {
    const { sessions, accountId } = setup();
    const { token } = sessions.create({ accountId });
    assert.equal(sessions.authenticate(token)?.accountId, accountId);
    assert.equal(sessions.authenticate('nope'), undefined);
  });

  it('rejects an expired token', () => {
    const { sessions, accountId } = setup();
    const past = new Date(Date.now() - SESSION_TTL_MS - 1000);
    const { token } = sessions.create({ accountId, now: past });
    assert.equal(sessions.authenticate(token), undefined);
  });

  it('revokes a single token', () => {
    const { sessions, accountId } = setup();
    const { token } = sessions.create({ accountId });
    sessions.revokeByToken(token);
    assert.equal(sessions.authenticate(token), undefined);
  });

  it('revokes every session for an account', () => {
    const { sessions, accountId } = setup();
    const a = sessions.create({ accountId });
    const b = sessions.create({ accountId });
    assert.equal(sessions.revokeAllForAccount(accountId), 2);
    assert.equal(sessions.authenticate(a.token), undefined);
    assert.equal(sessions.authenticate(b.token), undefined);
  });

  it('lists only live sessions', () => {
    const { sessions, accountId } = setup();
    sessions.create({ accountId });
    const b = sessions.create({ accountId });
    sessions.revokeByToken(b.token);
    assert.equal(sessions.listForAccount(accountId).length, 1);
  });
});
