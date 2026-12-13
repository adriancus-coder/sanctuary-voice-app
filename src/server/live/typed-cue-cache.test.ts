import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TypedCueCache, TYPED_CUE_TTL_MS } from './signal-service.ts';

describe('TypedCueCache', () => {
  it('keeps a typed message’s voice for a few minutes, for its own church only', () => {
    let now = 1_000;
    const cache = new TypedCueCache(() => now);
    const wav = Buffer.from('RIFF');
    cache.put('c1', 'msg_1', 'nb', wav);
    assert.equal(cache.get('c1', 'msg_1', 'nb'), wav);
    assert.equal(cache.get('c2', 'msg_1', 'nb'), undefined);
    assert.equal(cache.get('c1', 'msg_1', 'ru'), undefined);
    now += TYPED_CUE_TTL_MS;
    assert.equal(cache.get('c1', 'msg_1', 'nb'), undefined);
  });
});
