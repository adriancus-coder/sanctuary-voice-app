import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { BASE_LOCALE, CATALOGS, LISTENER_LOCALES, directionOf } from './catalog.ts';
import { builtInLocale, checkCompleteness, resolveBundle, format, nativeName, validString } from './resolve.ts';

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
  it('falls back to English for a language without a catalog, never to Romanian', () => {
    const bundle = resolveBundle('sw');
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

  it('serves the built-in languages in their own words (the listener sees no English)', () => {
    assert.equal(resolveBundle('es').strings['listen.heading.on'], 'Estás escuchando la traducción');
    assert.equal(resolveBundle('es').strings['live'], 'En directo');
    for (const lang of LISTENER_LOCALES) {
      if (lang === 'en') continue;
      const strings = resolveBundle(lang).strings;
      const english = CATALOGS['en'] ?? {};
      // Short words may coincide ("Live", "Pause", "Telefon {code}"); whole sentences must not.
      const same = Object.keys(english).filter((k) => strings[k] === english[k] && (english[k] ?? '').length > 16);
      assert.deepEqual(same, [], `${lang} still shows English for: ${same.join(', ')}`);
    }
  });

  it('finds the built-in catalog for regional codes, but not across scripts', () => {
    assert.equal(builtInLocale('pt-BR'), 'pt');
    assert.equal(builtInLocale('es-419'), 'es');
    assert.equal(builtInLocale('nn'), 'nb');
    assert.equal(builtInLocale('zh-hans'), 'zh');
    assert.equal(builtInLocale('zh-tw'), null);
    assert.equal(builtInLocale('sw'), null);
    assert.equal(resolveBundle('pt-br').strings['listen.showText'], 'Mostrar também o texto');
  });

  it('keeps the label/hint split and placeholders in a single string', () => {
    assert.equal(validString('song.voiceReadsVerses', 'La voz lee — una vez'), true);
    assert.equal(validString('song.voiceReadsVerses', 'La voz lee una vez'), false);
    assert.equal(validString('listen.speakingNow', 'Habla en {language}'), true);
    assert.equal(validString('listen.speakingNow', 'Habla en rumano'), false);
    assert.equal(validString('no.such.key', 'x'), false);
  });

  it('marks right-to-left languages', () => {
    assert.equal(resolveBundle('fa').dir, 'rtl');
    assert.equal(resolveBundle('ar').strings['live'], 'مباشر');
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
