import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { channelKey, normaliseVoice, streamTrackName, LISTENER_VOICES } from './voices.ts';

describe('listener voices', () => {
  it('keeps the default voice on the plain language key and track', () => {
    assert.equal(channelKey('ro', null), 'ro');
    assert.equal(streamTrackName('ro'), 'tr_ro');
    assert.equal(streamTrackName('ro', 'Kore'), 'tr_ro_Kore');
  });

  it('accepts only the offered voices', () => {
    for (const v of LISTENER_VOICES) assert.equal(normaliseVoice(v.id), v.id);
    assert.equal(normaliseVoice('Nobody'), null);
    assert.equal(normaliseVoice(undefined), null);
    assert.equal(normaliseVoice(3), null);
  });
});
