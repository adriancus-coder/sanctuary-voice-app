import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MockEngine } from '../../engine-test/mock-engine.ts';
import { FakeClock } from '../../engine-test/fake-clock.ts';
import { createLogger } from '../logger.ts';
import { AppError } from '../errors.ts';
import { testConfig } from '../test-support.ts';
import { RealtimeHub, makeConn, type Conn, type ServerMessage } from './realtime.ts';
import { LiveServiceRegistry, type PumpScheduler } from './registry.ts';
import { MockTransport } from './transport.ts';

function harness() {
  const clock = new FakeClock();
  const engine = new MockEngine({ clock, delayMs: 100, outputRatio: 1, outputSampleRate: 24000, speechThreshold: 0, detectedLanguage: 'ro-RO' });
  const transport = new MockTransport();
  const hub = new RealtimeHub();
  let pump: (() => void) | null = null;
  let stops = 0;
  const scheduler: PumpScheduler = {
    start: (fn) => {
      pump = fn;
      return () => {
        stops += 1;
      };
    },
  };
  const registry = new LiveServiceRegistry({
    config: testConfig(),
    log: createLogger({ level: 'silent' }),
    hub,
    engineFactory: () => engine,
    transportFactory: () => transport,
    scheduler,
    frameMs: 20,
    lingerMs: 0,
  });
  return { clock, engine, transport, hub, registry, getPump: () => pump, stops: () => stops };
}

function listener(hub: RealtimeHub, churchId: string, language: string): ServerMessage[] {
  const msgs: ServerMessage[] = [];
  const conn: Conn = makeConn({ id: `c-${language}`, churchId, role: 'listener', deviceCode: `d-${language}`, language, send: (m) => msgs.push(m) });
  hub.add(conn);
  return msgs;
}
const micFrame = (ms = 100) => new Int16Array(Math.round((ms / 1000) * 16000));

describe('LiveServiceRegistry', () => {
  it('refuses to start, with a named reason, when the translation engine has no key', async () => {
    const registry = new LiveServiceRegistry({
      config: testConfig(),
      log: createLogger({ level: 'silent' }),
      hub: new RealtimeHub(),
      transportFactory: () => new MockTransport(),
    });
    await assert.rejects(registry.start('ch1'), (err: unknown) => err instanceof AppError && err.statusCode === 503 && err.code === 'engine_unavailable');
    assert.equal(registry.isRunning('ch1'), false);
    assert.equal(registry.snapshot('ch1').running, false);
  });

  it('reports stopped and ignores consumers before start', async () => {
    const h = harness();
    assert.equal(h.registry.isRunning('ch1'), false);
    assert.equal(h.registry.snapshot('ch1').running, false);
    await h.registry.addConsumer('ch1', 'en', 'c1', 'listener'); // no service yet → no-op
    assert.equal(h.registry.snapshot('ch1').languages.length, 0);
  });

  it('starts a service, begins the pump, and drives translated audio to a consumer with text on the hub', async () => {
    const h = harness();
    const enMsgs = listener(h.hub, 'ch1', 'en');

    const started = await h.registry.start('ch1');
    assert.equal(started.running, true);
    assert.ok(h.getPump(), 'the pump scheduler was started');

    await h.registry.addConsumer('ch1', 'en', 'dev-1', 'listener');
    assert.equal(h.registry.snapshot('ch1').languages.find((l) => l.language === 'en')?.active, true);
    assert.ok(h.transport.tracks.has('en'));

    h.transport.pushMic(micFrame(100));
    await h.clock.advance(200);
    const pump = h.getPump();
    assert.ok(pump);
    for (let i = 0; i < 6; i++) pump();

    assert.ok((h.transport.tracks.get('en')?.frames.length ?? 0) >= 6, 'frames published to the track');
    assert.ok(enMsgs.some((m) => m.t === 'text' && m.language === 'en'), 'translation text reached the listener over the hub');
    assert.ok(enMsgs.some((m) => m.t === 'state'), 'state reached the listener over the hub');
    await h.registry.stop('ch1');
  });

  it('stops the pump and tears the transport down on stop', async () => {
    const h = harness();
    await h.registry.start('ch1');
    await h.registry.addConsumer('ch1', 'en', 'dev-1', 'listener');

    const stopped = await h.registry.stop('ch1');
    assert.equal(stopped.running, false);
    assert.equal(h.registry.isRunning('ch1'), false);
    assert.equal(h.stops(), 1, 'the pump was stopped exactly once');
    assert.equal(h.transport.micClosed, true);
  });

  it('drops a language session when its last consumer leaves', async () => {
    const h = harness();
    await h.registry.start('ch1');
    await h.registry.addConsumer('ch1', 'en', 'dev-1', 'listener');
    assert.equal(h.registry.snapshot('ch1').languages.length, 1);

    h.registry.removeConsumer('ch1', 'en', 'dev-1');
    assert.equal(h.registry.snapshot('ch1').languages.length, 0);
    assert.equal(h.transport.tracks.get('en')?.closed, true);
    await h.registry.stop('ch1');
  });
});
