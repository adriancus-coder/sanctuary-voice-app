import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { codeOf, isReconnecting, listenersByLanguage, parseParentMessage, stateMessage } from './worship-panel-link.ts';

const WORSHIP = 'https://worship.sanctuaryvoice.com';

describe('WORSHIP-TRANSLATE-PANEL messages', () => {
  it('WORSHIP-PANEL-LINK-01 a stop is taken only from the parent, from the origin the code was given for', () => {
    const stop = { source: 'worship', type: 'stop', id: 'r1' };
    assert.deepEqual(parseParentMessage(stop, WORSHIP, WORSHIP, true), { type: 'stop', id: 'r1' });
    assert.equal(parseParentMessage(stop, 'https://evil.example', WORSHIP, true), null);
    assert.equal(parseParentMessage(stop, WORSHIP, WORSHIP, false), null);
    assert.equal(parseParentMessage(stop, WORSHIP, null, true), null);
    assert.equal(parseParentMessage({ ...stop, type: 'start' }, WORSHIP, WORSHIP, true), null);
    assert.equal(parseParentMessage({ ...stop, id: '' }, WORSHIP, WORSHIP, true), null);
    assert.equal(parseParentMessage('stop', WORSHIP, WORSHIP, true), null);
  });

  it('WORSHIP-PANEL-LINK-02 reconnecting means running with the channel or the microphone not through', () => {
    assert.equal(isReconnecting(true, false, 'sending'), false);
    assert.equal(isReconnecting(true, true, 'sending'), true);
    assert.equal(isReconnecting(true, false, 'connecting'), true);
    assert.equal(isReconnecting(true, false, 'failed'), true);
    assert.equal(isReconnecting(false, true, 'failed'), false);
  });

  it('WORSHIP-PANEL-LINK-03 listeners are counted per language, listeners only', () => {
    const counts = listenersByLanguage([
      { role: 'listener', language: 'en' },
      { role: 'listener', language: 'en' },
      { role: 'listener', language: 'no' },
      { role: 'line-out', language: 'en' },
      { role: 'operator', language: null },
    ]);
    assert.deepEqual([...counts], [
      ['en', 2],
      ['no', 1],
    ]);
  });

  it('WORSHIP-PANEL-LINK-04 the state names what the worship page needs; the code is read from the address', () => {
    assert.deepEqual(stateMessage({ running: true, mic: 'sending', reconnecting: false, height: 301.2 }), { source: 'sv-panel', type: 'state', running: true, mic: 'sending', reconnecting: false, height: 302 });
    assert.equal(codeOf('?c=abcdefghijklmnopqrstuvwx&lang=ro'), 'abcdefghijklmnopqrstuvwx');
    assert.equal(codeOf('?c=short'), null);
    assert.equal(codeOf(''), null);
  });
});
