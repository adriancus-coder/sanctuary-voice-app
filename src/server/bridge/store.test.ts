import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { freshContext } from '../test-support.ts';
import { BridgeStore, BRIDGE_TOKEN_TTL_MS, CODE_TTL_MS, normaliseBridgeCode } from './store.ts';

function make(): { store: BridgeStore; churchId: string; clock: { now: number } } {
  const ctx = freshContext();
  const church = ctx.churches.create({ name: 'Betania' });
  const clock = { now: Date.parse('2026-12-06T09:00:00Z') };
  return { store: new BridgeStore(ctx.db, () => clock.now), churchId: church.id, clock };
}

describe('BridgeStore', () => {
  it('accepts a code once, of its own kind, and only until it expires', () => {
    const { store, churchId, clock } = make();
    const pair = store.createCode(churchId, 'pair');
    assert.equal(store.consumeCode(pair.code, 'connect'), 'invalid_code');
    assert.deepEqual(store.consumeCode(` ${pair.code.toLowerCase()} `, 'pair'), { churchId });
    assert.equal(store.consumeCode(pair.code, 'pair'), 'code_used');

    const late = store.createCode(churchId, 'connect');
    clock.now += CODE_TTL_MS + 1000;
    assert.equal(store.consumeCode(late.code, 'connect'), 'code_expired');
    assert.equal(store.consumeCode(42, 'pair'), 'invalid_code');
    assert.equal(normaliseBridgeCode('ab-cd 23'), null);
  });

  it('keeps only hashes, and ends a connection when its token expires or its pairing is revoked', () => {
    const { store, churchId, clock } = make();
    const { pairing, token } = store.createPairing(churchId, 'Betania Worship');
    assert.equal(store.pairingByToken(token)?.id, pairing.id);
    const first = store.createConnection(churchId, pairing.id, 'Duminică');
    const loose = store.createConnection(churchId, null, '');
    assert.equal(store.connectionByToken(first.token)?.id, first.connection.id);
    assert.equal(store.connectionByToken(token), undefined); // a pairing token is not a bridge token

    assert.deepEqual(store.revokePairing(churchId, pairing.id), [first.connection.id]);
    assert.equal(store.pairingByToken(token), undefined);
    assert.equal(store.connectionByToken(first.token), undefined);
    assert.equal(store.connectionByToken(loose.token)?.id, loose.connection.id);

    clock.now += BRIDGE_TOKEN_TTL_MS + 1000;
    assert.equal(store.connectionByToken(loose.token), undefined);
    assert.equal(store.connection(loose.connection.id), undefined);
    assert.deepEqual(store.connections(churchId), []);
  });
});
