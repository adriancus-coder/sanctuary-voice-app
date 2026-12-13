import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { baseLanguage, sameLanguage, SourceLanguageState } from './language.ts';

describe('language normalisation', () => {
  it('reduces region tags and unifies Norwegian', () => {
    assert.equal(baseLanguage('ro-RO'), 'ro');
    assert.equal(baseLanguage('en-US'), 'en');
    assert.equal(baseLanguage('nb-NO'), 'nb');
    assert.equal(baseLanguage('no'), 'nb');
    assert.equal(baseLanguage('nn'), 'nb');
  });
  it('matches same languages across shapes', () => {
    assert.equal(sameLanguage('ro-RO', 'ro'), true);
    assert.equal(sameLanguage('no', 'nb-NO'), true);
    assert.equal(sameLanguage('ro', 'nb'), false);
  });
});

describe('SourceLanguageState', () => {
  it('mutes the target that equals the detected source', () => {
    const s = new SourceLanguageState();
    assert.equal(s.stateFor('ro').muted, false); // no source yet
    assert.equal(s.setSource('ro-RO'), true);
    assert.equal(s.stateFor('ro').muted, true);
    assert.equal(s.stateFor('ro').reason, 'speaker-speaks-this-language');
    assert.equal(s.stateFor('en').muted, false);
    assert.equal(s.stateFor('nb').muted, false);
  });

  it('reports a change only when the base language changes, and handles a switch', () => {
    const s = new SourceLanguageState();
    assert.equal(s.setSource('ro-RO'), true);
    assert.equal(s.setSource('ro'), false); // same base, no change
    assert.equal(s.setSource('nb-NO'), true); // switched to Norwegian
    assert.equal(s.stateFor('nb').muted, true);
    assert.equal(s.stateFor('ro').muted, false);
  });
});

describe('SourceLanguageState with the church’s speaker languages (H10)', () => {
  it('takes the first speaker language as the source before anything is detected', () => {
    const s = new SourceLanguageState({ expected: ['ro', 'nb'] });
    assert.equal(s.source, 'ro');
    assert.equal(s.stateFor('ro').muted, true);
    assert.equal(s.stateFor('en').muted, false);
  });

  it('switches at once to another listed language', () => {
    const s = new SourceLanguageState({ expected: ['ro', 'nb'] });
    assert.equal(s.setSource('nb-NO', 0), true);
    assert.equal(s.stateFor('nb').muted, true);
    assert.equal(s.stateFor('ro').muted, false);
  });

  it('ignores a short burst of an unlisted language, but follows one that persists', () => {
    const s = new SourceLanguageState({ expected: ['ro'], unexpectedConfirmMs: 3000 });
    assert.equal(s.setSource('it', 1000), false, 'one misheard phrase');
    assert.equal(s.setSource('ro', 1500), false);
    assert.equal(s.setSource('it', 2000), false, 'the count starts again after a listed language');
    assert.equal(s.setSource('it', 4500), false);
    assert.equal(s.source, 'ro');
    // A guest preacher in English, for longer than 3 s.
    assert.equal(s.setSource('en-US', 10_000), false);
    assert.equal(s.setSource('en-US', 12_000), false);
    assert.equal(s.setSource('en-US', 13_000), true);
    assert.equal(s.stateFor('en').muted, true);
    assert.equal(s.stateFor('ro').muted, false, 'Romanian listeners now hear the guest translated');
  });

  it('follows a changed setting until a language is detected, then keeps the detected one', () => {
    const s = new SourceLanguageState({ expected: ['ro'] });
    assert.equal(s.setExpected(['nb', 'ro']), true);
    assert.equal(s.source, 'nb');
    s.setSource('ro', 0);
    assert.equal(s.setExpected(['nb']), false);
    assert.equal(s.source, 'ro');
  });

  it('accepts any language with no list (no church setting)', () => {
    const s = new SourceLanguageState();
    assert.equal(s.source, null);
    assert.equal(s.setSource('en', 0), true);
  });
});
