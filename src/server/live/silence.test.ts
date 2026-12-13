import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { LevelStats, SilenceGate, dbToRms, rmsToDb } from './silence.ts';

const VOICE = dbToRms(-30); // ordinary speech
const SOFT = dbToRms(-45); // a softly spoken prayer, still above the default −50 dBFS
const ROOM = dbToRms(-60); // a quiet room

describe('SilenceGate', () => {
  it('drops a turn that starts after the hold of quiet, and not before', () => {
    const gate = new SilenceGate({ holdMs: 15_000 }, 0);
    gate.onLevel(VOICE, 1_000);
    gate.onLevel(ROOM, 2_000);
    const turns = gate.turns();
    assert.equal(turns.admit(15_000).pass, true, '14 s after the last word: still passed');
    turns.end();
    const late = turns.admit(16_500);
    assert.equal(late.pass, false, '15.5 s of quiet: dropped');
    assert.equal(late.droppedTurnStart, true);
    assert.equal(turns.admit(16_600).droppedTurnStart, false, 'reported once per turn');
    assert.equal(turns.dropped, 1);
  });

  it('counts soft speech as voice, but not room noise', () => {
    const gate = new SilenceGate({ holdMs: 10_000 }, 0);
    for (let t = 0; t < 30_000; t += 20) gate.onLevel(t % 4000 < 1000 ? SOFT : ROOM, t);
    assert.equal(gate.quiet(30_000), false, 'a soft speaker with pauses keeps the gate open');
    for (let t = 30_000; t < 50_000; t += 20) gate.onLevel(ROOM, t);
    assert.equal(gate.quiet(50_000), true);
  });

  it('never cuts a turn that started with voice, however long it runs on', () => {
    const gate = new SilenceGate({ holdMs: 5_000, turnGapMs: 2_000 }, 0);
    gate.onLevel(VOICE, 0);
    const turns = gate.turns();
    for (let t = 1_000; t <= 20_000; t += 500) assert.equal(turns.admit(t).pass, true, `at ${String(t)}`);
  });

  it('lets a dropped turn through again as soon as voice is heard', () => {
    const gate = new SilenceGate({ holdMs: 5_000 }, 0);
    const turns = gate.turns();
    assert.equal(turns.admit(10_000).pass, false);
    gate.onLevel(VOICE, 10_100);
    assert.equal(turns.admit(10_200).pass, true);
  });

  it('starts a new turn after a gap in the output, and judges it afresh', () => {
    const gate = new SilenceGate({ holdMs: 5_000, turnGapMs: 2_000 }, 0);
    gate.onLevel(VOICE, 0);
    const turns = gate.turns();
    assert.equal(turns.admit(1_000).pass, true);
    assert.equal(turns.admit(4_000).pass, true, 'a gap under 5 s of quiet: still fine');
    assert.equal(turns.admit(9_000).pass, false, '3 s gap opened a new turn, now 9 s after the voice');
  });

  it('is off with holdMs 0', () => {
    const gate = new SilenceGate({ holdMs: 0 }, 0);
    assert.equal(gate.enabled, false);
    assert.equal(gate.turns().admit(1_000_000).pass, true);
  });

  it('treats the start as voice and a resume after a pause as voice', () => {
    const gate = new SilenceGate({ holdMs: 5_000 }, 100_000);
    assert.equal(gate.quiet(104_000), false);
    assert.equal(gate.quiet(106_000), true);
    gate.markVoice(200_000);
    assert.equal(gate.quiet(204_000), false);
  });
});

describe('LevelStats', () => {
  it('reports the quietest and loudest second of each minute', () => {
    const stats = new LevelStats(60_000);
    let out = null;
    for (let t = 0; t < 60_000 && out === null; t += 20) out = stats.onLevel(t < 30_000 ? ROOM : VOICE, 20);
    assert.deepEqual(out, { quietestDb: -60, loudestDb: -30 });
  });
  it('converts between dB and RMS', () => {
    assert.equal(Math.round(rmsToDb(dbToRms(-50))), -50);
    assert.equal(rmsToDb(0), -120);
  });
});
