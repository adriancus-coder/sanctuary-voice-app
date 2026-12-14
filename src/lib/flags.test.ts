import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { FLAG_IDS, flagBadge, flagFor } from './flags.ts';
import { LISTENER_LOCALES } from '../i18n/catalog.ts';

describe('flag mapping', () => {
  it('gives the languages the app started with their flags', () => {
    assert.equal(flagFor('ro'), 'ro');
    assert.equal(flagFor('nb'), 'no');
    assert.equal(flagFor('en'), 'gb');
    assert.equal(flagFor('ru'), 'ru');
    assert.equal(flagFor('uk'), 'ua');
  });

  it('maps a language, not a country code: Swedish, Danish, Czech, Greek, Japanese', () => {
    assert.equal(flagFor('sv'), 'se');
    assert.equal(flagFor('da'), 'dk');
    assert.equal(flagFor('cs'), 'cz');
    assert.equal(flagFor('el'), 'gr');
    assert.equal(flagFor('ja'), 'jp');
    assert.equal(flagFor('ko'), 'kr');
    assert.equal(flagFor('zh'), 'cn');
  });

  it('has no flag for a language without one obvious country', () => {
    assert.equal(flagFor('ar'), null);
    assert.equal(flagFor('fa'), null);
    assert.equal(flagFor('sw'), null);
    assert.equal(flagFor('ku'), null);
  });

  it('has no flag for an unknown or empty code', () => {
    assert.equal(flagFor('xx'), null);
    assert.equal(flagFor(''), null);
    assert.equal(flagFor('constructor'), null);
    assert.equal(flagFor('toString'), null);
  });

  it('reads the code whatever its case or separator', () => {
    assert.equal(flagFor('NB'), 'no');
    assert.equal(flagFor(' En '), 'gb');
    assert.equal(flagFor('pt_BR'), 'br');
  });

  it('lets a region change the picture only where it matters', () => {
    assert.equal(flagFor('pt-BR'), 'br');
    assert.equal(flagFor('pt-PT'), 'pt');
    assert.equal(flagFor('en-US'), 'us');
    assert.equal(flagFor('en-GB'), 'gb');
    assert.equal(flagFor('es-MX'), 'es');
    assert.equal(flagFor('zh-TW'), null);
    assert.equal(flagFor('zh-Hant'), null);
    assert.equal(flagFor('zh-CN'), 'cn');
  });

  it('answers only with flags the app can draw', () => {
    const drawn = new Set<string>(FLAG_IDS);
    assert.equal(drawn.size, FLAG_IDS.length, 'a flag id is listed twice');
    for (const code of [...LISTENER_LOCALES, 'nn', 'no', 'is', 'et', 'lv', 'lt', 'sr', 'hr', 'hy', 'ka', 'he', 'vi', 'th', 'id', 'hi', 'pt-br', 'en-us']) {
      const flag = flagFor(code);
      if (flag !== null) assert.ok(drawn.has(flag), `${code} maps to ${flag}, which is not drawn`);
    }
  });

  it('covers every built-in listener language with a flag or, on purpose, a badge', () => {
    const badges = LISTENER_LOCALES.filter((code) => flagFor(code) === null);
    assert.deepEqual([...badges].sort(), ['ar', 'fa']);
  });

  it('writes the badge as the language part of the code, in capitals', () => {
    assert.equal(flagBadge('ar'), 'AR');
    assert.equal(flagBadge('zh-Hant'), 'ZH');
    assert.equal(flagBadge('fa_IR'), 'FA');
  });
});
