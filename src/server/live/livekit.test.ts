import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mintToken, roomName, trackName, requireLiveKit } from './livekit.ts';
import { AppError } from '../errors.ts';

const config = { url: 'wss://example.livekit.cloud', apiKey: 'devkey', apiSecret: 'secret-which-is-long-enough-xx' };

interface Grant {
  video: { room?: string; roomJoin?: boolean; canPublish?: boolean; canSubscribe?: boolean; hidden?: boolean };
  sub?: string;
}
function decode(jwt: string): Grant {
  const part = jwt.split('.')[1] ?? '';
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as Grant;
}

describe('livekit tokens', () => {
  it('names rooms and tracks deterministically', () => {
    assert.equal(roomName('ch_123'), 'church_ch_123');
    assert.equal(trackName('ro'), 'tr_ro');
  });

  it('mints a listener token that can subscribe but not publish', async () => {
    const { token, room } = await mintToken(config, { churchId: 'ch_1', identity: 'A7K3', role: 'listener' });
    const g = decode(token);
    assert.equal(g.sub, 'A7K3');
    assert.equal(g.video.room, room);
    assert.equal(g.video.roomJoin, true);
    assert.equal(g.video.canPublish, false);
    assert.equal(g.video.canSubscribe, true);
  });

  it('mints an operator token that can publish but not subscribe', async () => {
    const { token } = await mintToken(config, { churchId: 'ch_1', identity: 'op', role: 'operator' });
    const g = decode(token);
    assert.equal(g.video.canPublish, true);
    assert.equal(g.video.canSubscribe, false);
  });

  it('mints a worker token that can both publish and subscribe', async () => {
    const { token } = await mintToken(config, { churchId: 'ch_1', identity: 'worker', role: 'worker' });
    const g = decode(token);
    assert.equal(g.video.canPublish, true);
    assert.equal(g.video.canSubscribe, true);
  });

  it('mints a monitor token that only subscribes and is hidden from the room', async () => {
    const { token } = await mintToken(config, { churchId: 'ch_1', identity: 'monitor-x', role: 'monitor' });
    const g = decode(token);
    assert.equal(g.video.canPublish, false);
    assert.equal(g.video.canSubscribe, true);
    assert.equal(g.video.hidden, true);
  });

  it('keeps listeners visible', async () => {
    const { token } = await mintToken(config, { churchId: 'ch_1', identity: 'A7K3', role: 'listener' });
    assert.notEqual(decode(token).video.hidden, true);
  });

  it('requireLiveKit throws a clear 503 when unconfigured', () => {
    assert.throws(() => requireLiveKit(undefined), (e) => e instanceof AppError && e.statusCode === 503);
  });
});
