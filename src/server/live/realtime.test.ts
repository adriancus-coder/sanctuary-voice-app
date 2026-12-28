import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { RealtimeHub, makeConn, type Conn, type ConnRole, type ServerMessage } from './realtime.ts';
import type { ServiceSnapshot } from './service.ts';

function fakeConn(id: string, churchId: string, role: ConnRole, language: string | null): { conn: Conn; msgs: ServerMessage[] } {
  const msgs: ServerMessage[] = [];
  const conn: Conn = makeConn({ id, churchId, role, deviceCode: `dev-${id}`, language, send: (m) => msgs.push(m) });
  return { conn, msgs };
}
const snap = (churchId: string): ServiceSnapshot => ({ churchId, running: true, startedAtMs: 0, source: 'ro', languages: [], songPause: { song: false, paused: false }, songOriginal: false, halted: false, waitingForVoice: false });

describe('RealtimeHub routing', () => {
  it('broadcasts state to every connection in the church only', () => {
    const hub = new RealtimeHub();
    const a = fakeConn('a', 'ch1', 'listener', 'en');
    const b = fakeConn('b', 'ch1', 'operator', null);
    const other = fakeConn('c', 'ch2', 'listener', 'en');
    hub.add(a.conn);
    hub.add(b.conn);
    hub.add(other.conn);

    hub.broadcastState('ch1', snap('ch1'));
    assert.equal(a.msgs.length, 1);
    assert.equal(b.msgs.length, 1);
    assert.equal(other.msgs.length, 0);
  });

  it('sends translation text to listeners on that language and to operators, not to other languages', () => {
    const hub = new RealtimeHub();
    const en = fakeConn('en', 'ch1', 'listener', 'en');
    const ru = fakeConn('ru', 'ch1', 'listener', 'ru');
    const op = fakeConn('op', 'ch1', 'operator', null);
    hub.add(en.conn);
    hub.add(ru.conn);
    hub.add(op.conn);

    hub.sendText('ch1', 'en', 'Hello', false, 1);
    assert.deepEqual(en.msgs, [{ t: 'text', language: 'en', text: 'Hello', final: false, entry: 1 }]);
    assert.equal(ru.msgs.length, 0);
    assert.equal(op.msgs.length, 1);
  });

  it('sends source text to everyone and targets a single device', () => {
    const hub = new RealtimeHub();
    const a = fakeConn('a', 'ch1', 'listener', 'en');
    const b = fakeConn('b', 'ch1', 'listener', 'ru');
    hub.add(a.conn);
    hub.add(b.conn);

    hub.sendSourceText('ch1', 'salut', true, 1);
    assert.equal(a.msgs.length, 1);
    assert.equal(b.msgs.length, 1);

    hub.toDevice('ch1', 'dev-a', { t: 'message', text: 'can you hear me?', preset: null });
    assert.equal(a.msgs.length, 2);
    assert.equal(b.msgs.length, 1);
  });

  it('counts listeners by language and stops delivering after removal', () => {
    const hub = new RealtimeHub();
    const a = fakeConn('a', 'ch1', 'listener', 'en');
    const b = fakeConn('b', 'ch1', 'listener', 'en');
    const op = fakeConn('op', 'ch1', 'operator', null);
    hub.add(a.conn);
    hub.add(b.conn);
    hub.add(op.conn);

    assert.equal(hub.countListeners('ch1'), 2);
    assert.equal(hub.countListeners('ch1', 'en'), 2);
    assert.equal(hub.countListeners('ch1', 'ru'), 0);

    hub.remove('ch1', 'a');
    hub.broadcastState('ch1', snap('ch1'));
    assert.equal(a.msgs.length, 0);
    assert.equal(b.msgs.length, 1);
    assert.equal(hub.countListeners('ch1', 'en'), 1);
  });
});
