import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { hashPassword, verifyPassword, assertStrongPassword } from './password.ts';
import { AppError } from '../errors.ts';

describe('password hashing', () => {
  it('round-trips a correct password and rejects a wrong one', async () => {
    const hash = await hashPassword('correct horse battery');
    assert.match(hash, /^scrypt\$/);
    assert.equal(await verifyPassword('correct horse battery', hash), true);
    assert.equal(await verifyPassword('wrong', hash), false);
  });

  it('produces a different hash each time (random salt)', async () => {
    const a = await hashPassword('same-password-x');
    const b = await hashPassword('same-password-x');
    assert.notEqual(a, b);
    assert.equal(await verifyPassword('same-password-x', a), true);
    assert.equal(await verifyPassword('same-password-x', b), true);
  });

  it('returns false for null or malformed stored values', async () => {
    assert.equal(await verifyPassword('x', null), false);
    assert.equal(await verifyPassword('x', 'not-a-hash'), false);
    assert.equal(await verifyPassword('x', 'scrypt$bad'), false);
  });

  it('enforces a minimum length', () => {
    assert.throws(() => { assertStrongPassword('short'); }, (e) => e instanceof AppError && e.statusCode === 400);
    assert.doesNotThrow(() => { assertStrongPassword('a-good-long-password'); });
  });
});
