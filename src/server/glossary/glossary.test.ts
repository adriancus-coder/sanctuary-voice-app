import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../db/db.ts';
import { ChurchStore } from '../churches/churches.ts';
import { GlossaryStore, LIVE_CONTEXT, MAX_LIVE_CHARS, glossaryLanguage, hintsFor, liveInstruction, matchEntries, normalise, textGlossaryBlock, type GlossaryEntry } from './glossary.ts';
import { STARTER_GLOSSARY } from './starter.ts';

const entry = (forms: Record<string, string>, note: string | null = null): GlossaryEntry => ({ id: `gl_${Object.values(forms)[0] ?? ''}`, forms, note });
const SPIRIT = entry({ ro: 'Duhul Sfânt', en: 'the Holy Spirit', nb: 'Den Hellige Ånd' });
const SUPPER = entry({ ro: 'Cina Domnului', en: "the Lord's Supper", nb: 'nattverden' }, 'not "dinner"');
const GRACE = entry({ ro: 'har', en: 'grace' });

describe('glossary matching (text prompts)', () => {
  it('ignores case and diacritics', () => {
    assert.equal(normalise('Împărăția ȘI Пётр'), 'imparatia si петр');
  });

  it('finds a term in an inflected form ("Duhului Sfânt", "Cinei Domnului")', () => {
    assert.deepEqual(matchEntries([SPIRIT, SUPPER], 'Prin puterea Duhului Sfânt'), [SPIRIT]);
    assert.deepEqual(matchEntries([SPIRIT, SUPPER], 'Astăzi luăm parte la Cina Domnului.'), [SUPPER]);
    assert.deepEqual(matchEntries([SPIRIT, SUPPER], 'după slujba cinei domnului'), [SUPPER]);
  });

  it('matches a form in any language, so a Norwegian notice finds the entry too', () => {
    assert.deepEqual(matchEntries([SPIRIT, SUPPER], 'Velkommen til nattverden i kveld'), [SUPPER]);
  });

  it('matches short words only whole: "har" (grace) is not found in "hartă"', () => {
    assert.deepEqual(matchEntries([GRACE], 'Uitați-vă pe hartă'), []);
    assert.deepEqual(matchEntries([GRACE], 'Prin har sunteți mântuiți'), [GRACE]);
  });

  it('leaves out terms that are not in the text, and caps the count', () => {
    assert.deepEqual(matchEntries([SPIRIT, SUPPER], 'Mutați mașina, vă rog'), []);
    const many = Array.from({ length: 60 }, (_, i) => entry({ ro: `cuvânt${String(i)}`, en: `word${String(i)}` }));
    const text = many.map((e) => e.forms['ro']).join(' ');
    assert.equal(matchEntries(many, text).length, 40);
  });

  it('gives hints only for entries with a form in a wanted language', () => {
    assert.deepEqual(hintsFor([SPIRIT, GRACE], 'Duhul Sfânt și harul', ['nb-NO']), [{ forms: SPIRIT.forms }]);
    assert.deepEqual(hintsFor([SUPPER], 'Cina Domnului', ['en']), [{ forms: SUPPER.forms, note: 'not "dinner"' }]);
  });

  it('writes the glossary block of a text prompt, empty without hints', () => {
    assert.equal(textGlossaryBlock(undefined), '');
    assert.equal(textGlossaryBlock([]), '');
    const block = textGlossaryBlock([{ forms: SUPPER.forms, note: 'not "dinner"' }]);
    assert.match(block, /- ro: Cina Domnului \| en: the Lord's Supper \| nb: nattverden \(not "dinner"\)/);
  });
});

describe('glossary for the live engine', () => {
  it('gives the religious context even with an empty glossary', () => {
    assert.equal(liveInstruction([], 'en'), LIVE_CONTEXT);
  });

  it('lists, for one target language, the other forms → the target form', () => {
    const text = liveInstruction([SPIRIT, SUPPER, GRACE], 'nb');
    assert.ok(text.startsWith(LIVE_CONTEXT));
    assert.match(text, /- Duhul Sfânt \/ the Holy Spirit → Den Hellige Ånd\n/);
    assert.match(text, /- Cina Domnului \/ the Lord's Supper → nattverden \(not "dinner"\)/);
    assert.doesNotMatch(text, /grace/, 'no Norwegian form: nothing to enforce');
  });

  it('treats "no" and "nb-NO" as Norwegian', () => {
    assert.equal(glossaryLanguage('no'), 'nb');
    assert.match(liveInstruction([SPIRIT], 'nb-NO'), /Den Hellige Ånd/);
  });

  it('stays within its size cap however big the glossary is', () => {
    const many = Array.from({ length: 400 }, (_, i) => entry({ ro: `un termen destul de lung numărul ${String(i)}`, en: `a fairly long term number ${String(i)}` }));
    const text = liveInstruction(many, 'en');
    assert.ok(text.length < LIVE_CONTEXT.length + MAX_LIVE_CHARS + 300, String(text.length));
    assert.match(text, /numărul 0 → a fairly long term number 0/, 'earliest entries first');
  });

  it('the starter set is sound: four languages each, no empty forms, under the live cap', () => {
    for (const s of STARTER_GLOSSARY) {
      assert.deepEqual(Object.keys(s.forms).sort(), ['en', 'nb', 'ro', 'ru']);
      for (const form of Object.values(s.forms)) assert.ok(form.trim().length > 0);
    }
    const all = STARTER_GLOSSARY.map((s, i) => ({ id: String(i), forms: s.forms, note: s.note ?? null }));
    for (const lang of ['en', 'nb', 'ro', 'ru']) assert.equal(liveInstruction(all, lang).split('\n- ').length - 1, STARTER_GLOSSARY.length, lang);
  });
});

describe('GlossaryStore', () => {
  function store() {
    const db = openDatabase(':memory:');
    const church = new ChurchStore(db).create({ name: 'Betania' });
    const other = new ChurchStore(db).create({ name: 'Elim' });
    return { glossary: new GlossaryStore(db), churchId: church.id, otherId: other.id };
  }

  it('adds, edits and removes terms per church', () => {
    const { glossary, churchId, otherId } = store();
    const added = glossary.add(churchId, { forms: { ro: '  Duhul   Sfânt ', 'nb-NO': 'Den Hellige Ånd', en: '' }, note: '' });
    assert.deepEqual(added.forms, { ro: 'Duhul Sfânt', nb: 'Den Hellige Ånd' });
    assert.equal(added.note, null);
    assert.equal(glossary.list(otherId).length, 0, 'another church does not see it');
    glossary.update(churchId, added.id, { forms: { ro: 'Duhul Sfânt', en: 'the Holy Spirit' }, note: 'never "Holy Ghost"' });
    assert.deepEqual(glossary.list(churchId), [{ id: added.id, forms: { ro: 'Duhul Sfânt', en: 'the Holy Spirit' }, note: 'never "Holy Ghost"' }]);
    assert.throws(() => glossary.update(otherId, added.id, { forms: { ro: 'x', en: 'y' } }), /not found/);
    glossary.remove(churchId, added.id);
    assert.equal(glossary.count(churchId), 0);
  });

  it('needs the term in at least two languages', () => {
    const { glossary, churchId } = store();
    assert.throws(() => glossary.add(churchId, { forms: { ro: 'Duhul Sfânt', en: ' ' } }), /at least two languages/);
  });

  it('adds the starter set once, and skips terms the church already has', () => {
    const { glossary, churchId } = store();
    glossary.add(churchId, { forms: { ro: 'duhul sfant', en: 'the Spirit' } });
    const added = glossary.addStarter(churchId);
    assert.equal(added, STARTER_GLOSSARY.length - 1, 'the church’s own Duhul Sfânt is kept');
    assert.equal(glossary.addStarter(churchId), 0);
    assert.equal(glossary.list(churchId)[0]?.forms['en'], 'the Spirit');
  });
});
