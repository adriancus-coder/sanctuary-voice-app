import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { channelKey, normaliseVoice, streamTrackName, DEFAULT_VOICE } from './voices.ts';

describe('listener voices', () => {
  it('keeps the default voice on the plain language key and track', () => {
    assert.equal(channelKey('ro', null), 'ro');
    assert.equal(streamTrackName('ro'), 'tr_ro');
    assert.equal(streamTrackName('ro', 'Charon'), 'tr_ro_Charon');
  });

  it('treats the default voice and anything unknown as the default stream', () => {
    assert.equal(normaliseVoice(DEFAULT_VOICE), null);
    assert.equal(normaliseVoice('Charon'), 'Charon');
    assert.equal(normaliseVoice('Aoede'), null);
    assert.equal(normaliseVoice(undefined), null);
    assert.equal(normaliseVoice(3), null);
  });
});
