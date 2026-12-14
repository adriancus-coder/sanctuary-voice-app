import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { churchSlugFromInput } from './church-address.ts';
import { slugify } from '../server/churches/churches.ts';

describe('churchSlugFromInput', () => {
  it('takes the address word as typed', () => {
    assert.equal(churchSlugFromInput('betel'), 'betel');
    assert.equal(churchSlugFromInput('  Betel-Oslo '), 'betel-oslo');
    assert.equal(churchSlugFromInput('/betel'), 'betel');
  });

  it('takes the church out of a whole link', () => {
    assert.equal(churchSlugFromInput('sanctuaryvoice.com/betel'), 'betel');
    assert.equal(churchSlugFromInput('https://dev.sanctuaryvoice.com/betel-oslo'), 'betel-oslo');
    assert.equal(churchSlugFromInput('https://sanctuaryvoice.com/betel/?lang=nb#x'), 'betel');
    assert.equal(churchSlugFromInput('HTTPS://SANCTUARYVOICE.COM/Betel'), 'betel');
    assert.equal(churchSlugFromInput('sanctuaryvoice.com/betel%20oslo'), 'betel-oslo');
  });

  it('reads a church name the way the address was made from it', () => {
    for (const name of ['Betel Oslo', 'Biserica Română Elim', 'Filadelfia Kirken, Bodø', 'Speranța 2']) {
      assert.equal(churchSlugFromInput(name), slugify(name), name);
    }
  });

  it('finds nothing to try in an empty field, a bare site name or signs alone', () => {
    assert.equal(churchSlugFromInput(''), null);
    assert.equal(churchSlugFromInput('   '), null);
    assert.equal(churchSlugFromInput('sanctuaryvoice.com'), null);
    assert.equal(churchSlugFromInput('https://sanctuaryvoice.com/'), null);
    assert.equal(churchSlugFromInput('???'), null);
  });
});
