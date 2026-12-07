import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TEAM_BASE_LOCALE, TEAM_CATALOGS, TEAM_LOCALES, resolveTeamBundle } from './team-catalog.ts';

const PLACEHOLDER = /\{(\w+)\}/g;
const placeholders = (value: string): string => [...new Set([...value.matchAll(PLACEHOLDER)].map((m) => m[1] ?? ''))].sort().join(',');

describe('team interface strings: parity across ro, en, nb', () => {
  const base = TEAM_CATALOGS[TEAM_BASE_LOCALE];
  const baseKeys = Object.keys(base).sort();

  for (const locale of TEAM_LOCALES) {
    it(`${locale} has exactly the base keys, nothing empty, the same placeholders`, () => {
      const strings = TEAM_CATALOGS[locale];
      assert.deepEqual(Object.keys(strings).sort(), baseKeys, `${locale}: keys differ from the base`);
      for (const key of baseKeys) {
        const value = strings[key] ?? '';
        assert.ok(value.trim().length > 0, `${locale}: "${key}" is empty`);
        assert.equal(placeholders(value), placeholders(base[key] ?? ''), `${locale}: placeholders differ in "${key}"`);
      }
    });
  }

  it('every counted noun has all three forms', () => {
    const nouns = new Set(baseKeys.filter((k) => k.startsWith('count.')).map((k) => k.split('.')[1]));
    for (const noun of nouns) {
      for (const form of ['one', 'few', 'many']) assert.ok(base[`count.${noun ?? ''}.${form}`], `count.${noun ?? ''}.${form} missing`);
    }
  });
});

describe('resolveTeamBundle', () => {
  it('serves the three team languages and falls back to English', () => {
    assert.equal(resolveTeamBundle('ro').strings['start.action'], 'Pornește traducerea');
    assert.equal(resolveTeamBundle('nb-NO').lang, 'nb');
    assert.equal(resolveTeamBundle('no').lang, 'nb');
    assert.equal(resolveTeamBundle('ru').lang, 'en');
    assert.equal(resolveTeamBundle('ru').strings['start.action'], 'Start the translation');
  });
});
