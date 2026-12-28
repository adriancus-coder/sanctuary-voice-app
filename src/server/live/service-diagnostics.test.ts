/**
 * LIVE-STATUS: each stream's state as the operator's status card shows it
 * (starting / running / reconnecting / stopped / error), with the plain reason,
 * the delay, the time since the last translated output, and the live events
 * the service writes for the event log.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MockEngine } from '../../engine-test/mock-engine.ts';
import { FakeClock } from '../../engine-test/fake-clock.ts';
import type { EngineSession, SessionListener, SessionOptions } from '../../engine-test/types.ts';
import { LiveService, type Scheduler } from './service.ts';
import { MockTransport } from './transport.ts';
import type { LiveEventInput } from './event-log.ts';

/** A mock engine whose opens can be made to fail or to hang. */
class TestEngine extends MockEngine {
  fail: string | null = null;
  hold: Promise<void> | null = null;
  override async openSession(options: SessionOptions, listener: SessionListener): Promise<EngineSession> {
    if (this.hold) await this.hold;
    if (this.fail !== null) throw new Error(this.fail);
    return super.openSession(options, listener);
  }
}

/** Retries never run by themselves here. */
const never: Scheduler = () => () => undefined;

function make(options: { maxSessions?: number } = {}) {
  const clock = new FakeClock();
  const engine = new TestEngine({ clock, delayMs: 100, outputRatio: 1, outputSampleRate: 24000, speechThreshold: 0 });
  const transport = new MockTransport();
  const events: LiveEventInput[] = [];
  let now = 1_000_000;
  const service = new LiveService({
    churchId: 'ch_1',
    engine,
    transport,
    sourceCandidates: ['ro'],
    lingerMs: 0,
    schedule: never,
    now: () => now,
    ...(options.maxSessions !== undefined ? { maxSessions: options.maxSessions } : {}),
    events: { onEvent: (e) => events.push(e) },
  });
  return {
    engine,
    transport,
    service,
    events,
    advance: (ms: number) => {
      now += ms;
    },
    stream: (key: string) => service.diagnostics().find((s) => s.key === key),
    emit: (i: number, event: Parameters<SessionListener>[0]) => {
      const open = engine.opens[i];
      assert.ok(open, `engine session ${String(i)} exists`);
      open.emit(event);
    },
  };
}

describe('LIVE-STATUS stream states', () => {
  it('running once the engine is open; the delay and the last output are reported', async () => {
    const { service, stream, emit, advance } = make();
    await service.start();
    await service.addConsumer('en', 'dev-1', 'listener');
    assert.equal(stream('en')?.state, 'running');
    assert.equal(stream('en')?.problem, null);
    assert.equal(stream('en')?.lastOutputAgoMs, null);
    assert.equal(stream('en')?.consumers, 1);
    emit(0, { type: 'audio', pcm: Buffer.alloc(960), sampleRate: 24000 });
    advance(4000);
    assert.equal(stream('en')?.lastOutputAgoMs, 4000);
    await service.stop();
  });

  it('reconnecting after Google closes the session, with the close code; running again after the reconnect', async () => {
    const { service, stream, emit, advance, events } = make();
    await service.start();
    await service.addConsumer('en', 'dev-1', 'listener');
    emit(0, { type: 'drop', reason: 'closed by server (1011 Internal error)', code: 1011 });
    assert.equal(stream('en')?.state, 'reconnecting');
    assert.equal(stream('en')?.problem?.code, '1011');
    advance(2000);
    emit(0, { type: 'reconnect' });
    assert.equal(stream('en')?.state, 'running');
    assert.equal(stream('en')?.problem, null);
    assert.equal(stream('en')?.reconnects, 1);
    const reconnect = events.find((e) => e.kind === 'engine_reconnect');
    assert.deepEqual({ lang: reconnect?.lang, code: reconnect?.code, ms: reconnect?.ms }, { lang: 'en', code: '1011', ms: 2000 });
    assert.ok(events.some((e) => e.kind === 'engine_drop' && e.code === '1011'));
    await service.stop();
  });

  it('error while the reconnect keeps failing, with the reason of the drop that started it', async () => {
    const { service, stream, emit } = make();
    await service.start();
    await service.addConsumer('en', 'dev-1', 'listener');
    emit(0, { type: 'drop', reason: 'closed by server (1011 RESOURCE_EXHAUSTED quota)', code: 1011 });
    emit(0, { type: 'error', message: 'still not reconnected after 5 attempts; trying again', reconnectFailures: 5 });
    assert.equal(stream('en')?.state, 'error');
    assert.equal(stream('en')?.problem?.code, 'quota');
    assert.match(stream('en')?.problem?.detail ?? '', /RESOURCE_EXHAUSTED/, 'the reason stays, not "still not reconnected"');
    await service.stop();
  });

  it('error when the engine does not open (an invalid key), starting while it is opening', async () => {
    const { service, stream, engine, events } = make();
    await service.start();
    let release = (): void => undefined;
    engine.hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const adding = service.addConsumer('de', 'dev-2', 'listener');
    assert.equal(stream('de')?.state, 'starting');
    engine.fail = 'API key not valid. Please pass a valid API key.';
    release();
    await adding;
    assert.equal(stream('de')?.state, 'error');
    assert.equal(stream('de')?.problem?.code, 'invalid_key');
    assert.ok(events.some((e) => e.kind === 'engine_start_failed' && e.code === 'invalid_key' && e.lang === 'de'));
    await service.stop();
  });

  it('LIVE-ERROR-REASON a refusal while opening keeps the close code and the reason', async () => {
    const { service, stream, engine } = make();
    await service.start();
    engine.fail = 'Live connection closed before setup completed (code 1007): Request contains an invalid argument.';
    await service.addConsumer('en', 'dev-1', 'listener');
    assert.equal(stream('en')?.problem?.code, '1007');
    assert.match(stream('en')?.problem?.detail ?? '', /invalid argument/);
    await service.stop();
  });

  it('LIVE-ERROR-REASON a track LiveKit does not take is not blamed on Google', async () => {
    const { service, stream, transport } = make();
    await service.start();
    transport.openTrack = () => Promise.reject(new Error('publish refused'));
    await service.addConsumer('en', 'dev-1', 'listener');
    assert.equal(stream('en')?.problem?.code, 'livekit');
    assert.equal(stream('en')?.problem?.detail, 'LiveKit: publish refused');
    await service.stop();
  });

  it('stopped, waiting for a place, when the church already runs the most streams allowed', async () => {
    const { service, stream, events } = make({ maxSessions: 1 });
    await service.start();
    await service.addConsumer('en', 'dev-1', 'listener');
    await service.addConsumer('de', 'dev-2', 'listener');
    assert.equal(stream('en')?.state, 'running');
    assert.equal(stream('de')?.state, 'stopped');
    assert.equal(stream('de')?.problem?.code, 'capped');
    assert.ok(events.some((e) => e.kind === 'stream_capped' && e.lang === 'de'));
    // The place frees up: the waiting one starts.
    service.removeConsumer('en', 'dev-1');
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(stream('de')?.state, 'running');
    assert.equal(stream('de')?.problem, null);
    await service.stop();
  });

  it('a stream with a chosen voice is its own row (language_voice)', async () => {
    const { service } = make();
    await service.start();
    await service.addConsumer('en', 'dev-1', 'listener', 'Charon');
    assert.deepEqual(
      service.diagnostics().map((s) => [s.key, s.voice]),
      [['en_Charon', 'Charon']],
    );
    await service.stop();
  });

  it('writes lang_start, engine_open and lang_stop as people come and go', async () => {
    const { service, events } = make();
    await service.start();
    await service.addConsumer('en', 'dev-1', 'listener');
    service.removeConsumer('en', 'dev-1');
    assert.deepEqual(
      events.map((e) => [e.kind, e.lang]),
      [
        ['lang_start', 'en'],
        ['engine_open', 'en'],
        ['lang_stop', 'en'],
      ],
    );
    await service.stop();
  });
});
