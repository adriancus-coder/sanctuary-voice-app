import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { BASE_LOCALE, CATALOGS, LISTENER_LOCALES, directionOf } from './catalog.ts';
import { checkCompleteness, resolveBundle, format, nativeName } from './resolve.ts';

describe('i18n catalog parity', () => {
  it('ships every listener locale', () => {
    for (const loc of LISTENER_LOCALES) assert.ok(CATALOGS[loc], `missing catalog: ${loc}`);
    assert.ok(CATALOGS[BASE_LOCALE], 'missing base catalog');
  });

  it('every locale has exactly the base keys, no empties, matching placeholders', () => {
    for (const [loc, strings] of Object.entries(CATALOGS)) {
      const result = checkCompleteness(strings);
      assert.ok(
        result.ok,
        `locale ${loc} fails parity: ${JSON.stringify({ missing: result.missing, extra: result.extra, empty: result.empty, placeholders: result.mismatchedPlaceholders })}`,
      );
    }
  });
});

describe('i18n resolver', () => {
  it('falls back to English for an unknown language, never to Romanian', () => {
    const bundle = resolveBundle('de');
    assert.equal(bundle.strings['action.haveProblem'], CATALOGS['en']?.['action.haveProblem']);
    assert.notEqual(bundle.strings['action.haveProblem'], CATALOGS['ro']?.['action.haveProblem']);
  });

  it('overlays a known language over English', () => {
    const bundle = resolveBundle('ro');
    assert.equal(bundle.strings['action.haveProblem'], 'Am o problemă');
  });

  it('applies church overrides on top of everything', () => {
    const bundle = resolveBundle('ro', { 'action.haveProblem': 'Ajutor' });
    assert.equal(bundle.strings['action.haveProblem'], 'Ajutor');
  });

  it('marks right-to-left languages', () => {
    assert.equal(directionOf('ar'), 'rtl');
    assert.equal(directionOf('ro'), 'ltr');
    assert.equal(resolveBundle('he').dir, 'rtl');
  });

  it('formats placeholders and native names', () => {
    assert.equal(format('Phone {code}', { code: 'A7K3' }), 'Phone A7K3');
    assert.equal(format('Next: {section}', {}), 'Next: {section}');
    assert.equal(nativeName('nb'), 'Norsk');
    assert.equal(nativeName('zz'), 'ZZ');
  });

  it('completeness rejects a set missing a key or with a placeholder mismatch', () => {
    const base = { ...(CATALOGS['en'] ?? {}) };
    const missingOne = { ...base };
    delete missingOne['live'];
    assert.equal(checkCompleteness(missingOne).ok, false);

    const badPlaceholder = { ...base, 'listen.speakingNow': 'speaking now' };
    assert.equal(checkCompleteness(badPlaceholder).ok, false);
  });
});
