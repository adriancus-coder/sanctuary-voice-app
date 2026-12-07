import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseClientMessage } from './protocol.ts';

describe('parseClientMessage', () => {
  it('accepts the known messages', () => {
    assert.deepEqual(parseClientMessage('{"t":"subscribe","language":"nb"}'), { t: 'subscribe', language: 'nb' });
    assert.deepEqual(parseClientMessage('{"t":"ping","c":12}'), { t: 'ping', c: 12 });
    assert.deepEqual(parseClientMessage('{"t":"played","seq":3,"transitMs":80.5,"bufferMs":null}'), { t: 'played', seq: 3, transitMs: 80.5, bufferMs: null });
    assert.deepEqual(parseClientMessage('{"t":"tone","played":true}'), { t: 'tone', played: true });
    assert.deepEqual(parseClientMessage('{"t":"diag","state":{"playing":true,"ua":"x"}}'), { t: 'diag', state: { playing: true, ua: 'x' } });
  });

  it('drops anything malformed, unknown or oversized', () => {
    assert.equal(parseClientMessage('not json'), null);
    assert.equal(parseClientMessage('{"t":"shutdown"}'), null);
    assert.equal(parseClientMessage('{"t":"tone","played":"yes"}'), null);
    assert.equal(parseClientMessage('{"t":"subscribe","language":"../../etc"}'), null);
    assert.equal(parseClientMessage('{"t":"diag","state":{"nested":{"a":1}}}'), null);
    assert.equal(parseClientMessage(JSON.stringify({ t: 'diag', state: { ua: 'x'.repeat(9000) } })), null);
  });
});
