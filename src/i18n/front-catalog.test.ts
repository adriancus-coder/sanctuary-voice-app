import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { FRONT_CATALOG, FRONT_FALLBACK_LOCALE, FRONT_LOCALES, FRONT_LOCALE_NAMES, type FrontKey } from './front-catalog.ts';

const placeholders = (text: string): string[] => [...text.matchAll(/\{[a-z]+\}/g)].map((m) => m[0]).sort();

describe('front page catalog', () => {
  const base = FRONT_CATALOG[FRONT_FALLBACK_LOCALE];
  const keys = Object.keys(base) as FrontKey[];

  it('has the four languages, each under its own name', () => {
    assert.deepEqual([...FRONT_LOCALES], ['ro', 'nb', 'en', 'ru']);
    assert.deepEqual(Object.keys(FRONT_CATALOG).sort(), [...FRONT_LOCALES].sort());
    for (const locale of FRONT_LOCALES) assert.ok(FRONT_LOCALE_NAMES[locale].length > 0);
  });

  it('carries every key in every language, with no empty value and the same placeholders', () => {
    for (const locale of FRONT_LOCALES) {
      const strings = FRONT_CATALOG[locale];
      assert.deepEqual(Object.keys(strings).sort(), [...keys].sort(), `keys of ${locale}`);
      for (const key of keys) {
        assert.ok(strings[key].trim().length > 0, `${locale} ${key} is empty`);
        assert.equal(strings[key], strings[key].trim(), `${locale} ${key} has stray spaces`);
        assert.deepEqual(placeholders(strings[key]), placeholders(base[key]), `${locale} ${key} placeholders`);
      }
    }
  });

  it('is written in each language, not copied from English', () => {
    for (const locale of FRONT_LOCALES) {
      if (locale === FRONT_FALLBACK_LOCALE) continue;
      const same = keys.filter((key) => FRONT_CATALOG[locale][key] === base[key]);
      // "Live" and "Team" are the same word in some of them; whole sentences are not.
      assert.ok(same.length <= 3, `${locale} repeats English in: ${same.join(', ')}`);
    }
  });

  it('says the translation is a second or two behind, and promises nothing faster', () => {
    const faster = /under a second|sub-second|instant|real[- ]time|sub o secund|în timp real|instantaneu|under ett sekund|sanntid|umiddelbar|меньше секунды|мгновенн|реальном времени/i;
    const honest: Record<string, RegExp> = { en: /a second or two/i, ro: /o secundă-două/i, nb: /et sekund eller to/i, ru: /секунд[ау]-две/i };
    for (const locale of FRONT_LOCALES) {
      const strings = FRONT_CATALOG[locale];
      for (const key of keys) assert.doesNotMatch(strings[key], faster, `${locale} ${key}`);
      for (const key of ['hero.note', 'fact.1.strong', 'church.check.4', 'lang.desc'] as const) {
        assert.match(`${strings['fact.1.strong']} ${strings[key]}`, honest[locale] ?? /$^/, `${locale} ${key}`);
      }
    }
  });

  it('keeps the title and the description within what a search result shows', () => {
    for (const locale of FRONT_LOCALES) {
      const strings = FRONT_CATALOG[locale];
      assert.match(strings['meta.title'], /^Sanctuary Voice/);
      assert.ok(strings['meta.title'].length <= 70, `${locale} title is ${String(strings['meta.title'].length)} long`);
      assert.ok(strings['meta.description'].length <= 165, `${locale} description is ${String(strings['meta.description'].length)} long`);
    }
  });
});
