import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { newId, newDeviceCode, newSecret } from './ids.ts';

describe('newId', () => {
  it('prefixes and is unambiguous base32', () => {
    const id = newId('ch');
    assert.match(id, /^ch_[0-9A-HJKMNP-TV-Z]+$/);
  });
  it('is practically unique', () => {
    const set = new Set(Array.from({ length: 2000 }, () => newId('x')));
    assert.equal(set.size, 2000);
  });
});

describe('newDeviceCode', () => {
  it('is four readable characters by default', () => {
    const code = newDeviceCode();
    assert.equal(code.length, 4);
    assert.match(code, /^[A-HJ-NP-Z2-9]+$/); // no I, L, O, 0, 1
  });
});

describe('newSecret', () => {
  it('is url-safe base64 of the requested entropy', () => {
    const s = newSecret(32);
    assert.match(s, /^[A-Za-z0-9_-]+$/);
    assert.ok(s.length >= 40);
  });
});
