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
