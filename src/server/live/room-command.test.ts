import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { RealtimeHub, makeConn, type ConnRole } from './realtime.ts';
import { MAX_SPREAD_MS, planRoomCommand } from './room-command.ts';

function room(entries: { id: string; role?: ConnRole; device?: string; language?: string | null; playing?: boolean; visible?: boolean }[]) {
  const hub = new RealtimeHub();
  for (const e of entries) {
    const conn = makeConn({ id: e.id, churchId: 'c', role: e.role ?? 'listener', deviceCode: e.device ?? `D-${e.id}`, language: e.language === undefined ? 'en' : e.language, send: () => undefined });
    if (e.playing !== undefined) conn.diag = { playing: e.playing, visible: e.visible ?? true };
    hub.add(conn);
  }
  return hub.listeners('c');
}

describe('room commands (Reîncarcă / Reconectează for everyone)', () => {
  it('reload goes to every listener phone, never to a line-out or an operator', () => {
    const listeners = room([
      { id: 'a', playing: true },
      { id: 'b', playing: false },
      { id: 'c' },
      { id: 'd', language: null },
      { id: 'out', role: 'line-out', playing: true },
      { id: 'op', role: 'operator' },
    ]);
    const plan = planRoomCommand(listeners, 'reload');
    assert.deepEqual(plan.sends.map((s) => s.connId).sort(), ['a', 'b', 'c', 'd']);
    assert.equal(plan.devices, 4);
  });

  it('reconnect goes only to phones with sound on (screen locked counts) and a language', () => {
    const listeners = room([
      { id: 'on', playing: true },
      { id: 'locked', playing: true, visible: false },
      { id: 'off', playing: false },
      { id: 'quiet' },
      { id: 'away', playing: false, visible: false },
      { id: 'out', role: 'line-out', playing: true },
    ]);
    const plan = planRoomCommand(listeners, 'reconnect');
    assert.deepEqual(plan.sends.map((s) => s.connId).sort(), ['locked', 'on']);
  });

  it('counts a phone with two tabs once', () => {
    const listeners = room([
      { id: 't1', device: 'SAME', playing: true },
      { id: 't2', device: 'SAME', playing: true, language: 'nb' },
      { id: 'x', playing: true },
    ]);
    const plan = planRoomCommand(listeners, 'reconnect');
    assert.equal(plan.sends.length, 3);
    assert.equal(plan.devices, 2);
  });

  it('spreads a room over a short random wait, capped; one phone acts at once', () => {
    assert.deepEqual(planRoomCommand(room([{ id: 'a' }]), 'reload', () => 0.99).sends.map((s) => s.delayMs), [0]);
    const ten = planRoomCommand(
      room(Array.from({ length: 10 }, (_, i) => ({ id: `p${String(i)}` }))),
      'reload',
      () => 0.5,
    );
    assert.equal(ten.spreadMs, 500);
    for (const s of ten.sends) assert.equal(s.delayMs, 250);
    const full = planRoomCommand(
      room(Array.from({ length: 400 }, (_, i) => ({ id: `p${String(i)}` }))),
      'reload',
      () => 0.999,
    );
    assert.equal(full.spreadMs, MAX_SPREAD_MS);
    for (const s of full.sends) assert.ok(s.delayMs < MAX_SPREAD_MS);
  });

  it('an empty room plans nothing', () => {
    const plan = planRoomCommand([], 'reconnect');
    assert.deepEqual(plan, { sends: [], devices: 0, spreadMs: 0 });
  });
});
