import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { normaliseVoice, streamTrackName, voiceLabelKey, PRESET_VOICES, STREAM_VOICES } from './voices.ts';

describe('GEMINI-SAVE stream voices', () => {
  it('names one track per language', () => {
    assert.equal(streamTrackName('ro'), 'tr_ro');
  });

  it("offers the speaker's own voice first, then a woman's and a man's", () => {
    assert.deepEqual(STREAM_VOICES.map((v) => v.id), [null, 'Kore', 'Charon']);
    assert.deepEqual(PRESET_VOICES, ['Kore', 'Charon']);
  });

  it("treats anything not offered as the speaker's own voice", () => {
    assert.equal(normaliseVoice('Charon'), 'Charon');
    assert.equal(normaliseVoice('Aoede'), null);
    assert.equal(normaliseVoice(undefined), null);
    assert.equal(normaliseVoice(3), null);
    assert.equal(voiceLabelKey(null), 'langs.voice.speaker');
    assert.equal(voiceLabelKey('Charon'), 'langs.voice.man');
    assert.equal(voiceLabelKey('Aoede'), 'langs.voice.speaker');
  });
});
