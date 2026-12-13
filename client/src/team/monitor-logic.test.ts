import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  boostDb,
  clampVolume,
  gainOf,
  MAX_VOLUME,
  meterLevel,
  monitorStatus,
  parseSavedVolume,
  runningStreams,
  stepVolume,
  streamKeyOf,
  TrackFollower,
  voiceLabelKey,
  type MonitorStatusInput,
} from './monitor-logic.ts';
import type { LanguageState, ServiceSnapshot } from '../listener/realtime.ts';

function lang(language: string, over: Partial<LanguageState> = {}): LanguageState {
  return { language, voice: null, consumers: 1, active: true, connected: true, muted: false, lagMs: 0, latencyMs: 900, speed: 1, droppedMs: 0, ...over };
}
function service(languages: LanguageState[], running = true): ServiceSnapshot {
  return { churchId: 'ch_1', running, startedAtMs: running ? 1 : null, source: 'ro', languages };
}

describe('monitor volume and boost', () => {
  it('maps percent to gain, 100 % unchanged, up to 4× boost', () => {
    assert.equal(gainOf(100), 1);
    assert.equal(gainOf(0), 0);
    assert.equal(gainOf(250), 2.5);
    assert.equal(gainOf(MAX_VOLUME), 4);
    assert.equal(gainOf(900), 4, 'never above the maximum boost');
    assert.equal(gainOf(-20), 0);
  });

  it('says the boost in dB only above 100 %', () => {
    assert.equal(boostDb(100), 0);
    assert.equal(boostDb(50), 0);
    assert.equal(boostDb(200), 6);
    assert.equal(boostDb(400), 12);
  });

  it('steps through the volume steps and stops at the ends', () => {
    assert.equal(stepVolume(100, 1), 125);
    assert.equal(stepVolume(100, -1), 75);
    assert.equal(stepVolume(110, 1), 125, 'from between two steps, to the next one');
    assert.equal(stepVolume(110, -1), 100);
    assert.equal(stepVolume(400, 1), 400);
    assert.equal(stepVolume(0, -1), 0);
  });

  it('reads a saved volume safely', () => {
    assert.equal(parseSavedVolume(null), 100);
    assert.equal(parseSavedVolume(''), 100);
    assert.equal(parseSavedVolume('nonsense'), 100);
    assert.equal(parseSavedVolume('200'), 200);
    assert.equal(parseSavedVolume('9999'), 400);
    assert.equal(clampVolume(Number.NaN), 100);
  });

  it('turns samples into a meter level', () => {
    assert.equal(meterLevel([]), 0);
    assert.equal(meterLevel([0, 0, 0]), 0);
    assert.equal(meterLevel([1, -1, 1, -1]), 1);
    const quiet = meterLevel(new Array<number>(64).fill(0.001)); // −60 dB
    assert.ok(quiet < 0.01);
    const half = meterLevel(new Array<number>(64).fill(0.0316)); // −30 dB
    assert.ok(Math.abs(half - 0.5) < 0.01);
  });
});

describe('which streams the monitor offers (cost rule)', () => {
  it('offers only streams already running, in both voices', () => {
    const s = service([lang('en'), lang('nb', { active: false, consumers: 0 }), lang('en', { voice: 'Charon' })]);
    assert.deepEqual(runningStreams(s), [
      { language: 'en', voice: null },
      { language: 'en', voice: 'Charon' },
    ]);
  });

  it('offers nothing while the service is stopped', () => {
    assert.deepEqual(runningStreams(service([lang('en')], false)), []);
    assert.deepEqual(runningStreams(null), []);
  });

  it('names the track and the voice of a stream', () => {
    assert.equal(streamKeyOf({ language: 'en', voice: null }), 'tr_en');
    assert.equal(streamKeyOf({ language: 'en', voice: 'Charon' }), 'tr_en_Charon');
    assert.equal(voiceLabelKey(null), 'monitor.voice.woman');
    assert.equal(voiceLabelKey('Kore'), 'monitor.voice.woman');
    assert.equal(voiceLabelKey('Charon'), 'monitor.voice.man');
  });
});

describe('monitor status', () => {
  const base: MonitorStatusInput = {
    service: service([lang('en')]),
    chosen: { language: 'en', voice: null },
    on: true,
    link: 'connected',
    hasTrack: true,
    mutedLocally: false,
  };

  it('plays, or says it is muted here', () => {
    assert.equal(monitorStatus(base), 'playing');
    assert.equal(monitorStatus({ ...base, mutedLocally: true }), 'muted');
  });

  it('is off until turned on', () => {
    assert.equal(monitorStatus({ ...base, on: false }), 'off');
    assert.equal(monitorStatus({ ...base, chosen: null }), 'off');
  });

  it('waits for a stream that stopped instead of starting it', () => {
    assert.equal(monitorStatus({ ...base, service: service([lang('en', { active: false, consumers: 0 })]) }), 'not-running');
    assert.equal(monitorStatus({ ...base, service: service([]) }), 'not-running');
    assert.equal(monitorStatus({ ...base, service: service([lang('en')], false) }), 'not-running');
    assert.equal(monitorStatus({ ...base, service: service([lang('en', { active: false, capped: true })]) }), 'capped');
  });

  it('tells its own reconnect from the engine reconnecting and from a missing track', () => {
    assert.equal(monitorStatus({ ...base, link: 'connecting' }), 'connecting');
    assert.equal(monitorStatus({ ...base, link: 'reconnecting' }), 'reconnecting');
    assert.equal(monitorStatus({ ...base, service: service([lang('en', { connected: false })]) }), 'engine-reconnecting');
    assert.equal(monitorStatus({ ...base, hasTrack: false }), 'waiting-track');
  });

  it('says when the speaker speaks the monitored language', () => {
    assert.equal(monitorStatus({ ...base, service: service([lang('en', { muted: true })]) }), 'same-language');
  });

  it('tells the two voices of a language apart', () => {
    const s = service([lang('en'), lang('en', { voice: 'Charon', active: false, consumers: 0 })]);
    assert.equal(monitorStatus({ ...base, service: s, chosen: { language: 'en', voice: null } }), 'playing');
    assert.equal(monitorStatus({ ...base, service: s, chosen: { language: 'en', voice: 'Charon' } }), 'not-running');
  });
});

describe('TrackFollower: re-attach without a tap', () => {
  it('subscribes and attaches only the wanted track', () => {
    const f = new TrackFollower();
    f.want('tr_en');
    assert.equal(f.shouldSubscribe('tr_en'), true);
    assert.equal(f.shouldSubscribe('tr_nb'), false);
    assert.equal(f.offer('tr_nb', 'a'), 'ignore');
    assert.equal(f.offer('tr_en', 'a'), 'attach');
    assert.equal(f.offer('tr_en', 'a'), 'same');
    assert.equal(f.attached, true);
  });

  it('attaches the fresh track the worker publishes after a rejoin', () => {
    const f = new TrackFollower();
    f.want('tr_en');
    f.offer('tr_en', 'old');
    assert.equal(f.lost('old'), true);
    assert.equal(f.attached, false);
    assert.equal(f.offer('tr_en', 'new'), 'attach');
    assert.equal(f.attached, true);
  });

  it('takes a new track even before the old one is reported gone', () => {
    const f = new TrackFollower();
    f.want('tr_en');
    f.offer('tr_en', 'old');
    assert.equal(f.offer('tr_en', 'new'), 'attach');
    assert.equal(f.lost('old'), false, 'the old one is no longer the one playing');
    assert.equal(f.attached, true);
  });

  it('drops what plays when another stream is chosen, and after the room is lost', () => {
    const f = new TrackFollower();
    f.want('tr_en');
    f.offer('tr_en', 'a');
    f.want('tr_en_Charon');
    assert.equal(f.attached, false);
    assert.equal(f.offer('tr_en', 'a'), 'ignore');
    assert.equal(f.offer('tr_en_Charon', 'b'), 'attach');
    f.reset();
    assert.equal(f.attached, false);
    assert.equal(f.offer('tr_en_Charon', 'b'), 'attach', 'the same track id after a room rejoin is attached again');
  });
});
