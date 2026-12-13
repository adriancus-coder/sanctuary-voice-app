import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MockEngine } from '../../engine-test/mock-engine.ts';
import { FakeClock } from '../../engine-test/fake-clock.ts';
import { LiveService, type ServiceSnapshot } from './service.ts';
import { MockTransport } from './transport.ts';

function make(detected = 'ro-RO') {
  const clock = new FakeClock();
  const engine = new MockEngine({ clock, delayMs: 100, outputRatio: 1, outputSampleRate: 24000, speechThreshold: 0, detectedLanguage: detected });
  const transport = new MockTransport();
  const states: ServiceSnapshot[] = [];
  const texts: { language: string; text: string }[] = [];
  const service = new LiveService({
    churchId: 'ch_1',
    engine,
    transport,
    sourceCandidates: ['ro', 'nb'],
    events: { onState: (s) => states.push(s), onText: (t) => texts.push({ language: t.language, text: t.text }) },
  });
  return { clock, engine, transport, service, states, texts };
}
/** A mock engine that counts its sessions and can be told to fail the next open. */
class CountingEngine extends MockEngine {
  opened = 0;
  closed = 0;
  failNext = false;
  override async openSession(...args: Parameters<MockEngine['openSession']>): ReturnType<MockEngine['openSession']> {
    if (this.failNext) {
      this.failNext = false;
      throw new Error('handshake failed');
    }
    this.opened += 1;
    const session = await super.openSession(...args);
    const close = session.close.bind(session);
    return {
      ...session,
      outputSampleRate: session.outputSampleRate,
      sendAudio: session.sendAudio.bind(session),
      finish: session.finish.bind(session),
      close: async () => {
        this.closed += 1;
        await close();
      },
    };
  }
}
const micFrame = (ms = 100) => new Int16Array(Math.round((ms / 1000) * 16000));

describe('LiveService consumer lifecycle', () => {
  it('starts no engine session until a language has a consumer, and stops it when the last leaves', async () => {
    const { service, transport } = make();
    await service.start();
    assert.equal(service.snapshot().languages.length, 0);

    await service.addConsumer('en', 'dev-1', 'listener');
    assert.equal(service.snapshot().languages.find((l) => l.language === 'en')?.active, true);
    assert.ok(transport.tracks.has('en'));

    service.removeConsumer('en', 'dev-1');
    assert.equal(service.snapshot().languages.length, 0);
    assert.equal(transport.tracks.get('en')?.closed, true);
    await service.stop();
  });

  it('says when the service started, and nothing once it is stopped', async () => {
    const { service } = make();
    assert.equal(service.snapshot().startedAtMs, null);
    const before = Date.now();
    await service.start();
    const startedAtMs = service.snapshot().startedAtMs;
    assert.ok(startedAtMs !== null && startedAtMs >= before && startedAtMs <= Date.now());
    await service.stop();
    assert.equal(service.snapshot().startedAtMs, null);
  });
});

describe('LiveService audio path', () => {
  it('feeds the mic to the engine and paces translated audio onto the language track', async () => {
    const { clock, service, transport, texts } = make();
    await service.start();
    await service.addConsumer('en', 'dev-1', 'listener');

    transport.pushMic(micFrame(100));
    await clock.advance(200); // let the mock engine deliver after its delay

    const en = service.snapshot().languages.find((l) => l.language === 'en');
    assert.ok(en && en.lagMs > 0, 'translated audio should be queued');

    for (let i = 0; i < 6; i++) service.pump(); // 6 × 20 ms = 120 ms ≥ the 100 ms produced
    assert.ok((transport.tracks.get('en')?.frames.length ?? 0) >= 6);
    assert.ok(texts.some((t) => t.language === 'en'));
    await service.stop();
  });
});

describe('LiveService same-language muting', () => {
  it('mutes a target equal to the detected source and publishes no audio for it', async () => {
    const { clock, service, transport } = make('ro-RO');
    await service.start();
    await service.addConsumer('ro', 'dev-ro', 'listener');
    await service.addConsumer('en', 'dev-en', 'listener');

    transport.pushMic(micFrame(100));
    await clock.advance(200);

    const snap = service.snapshot();
    assert.equal(snap.source?.toLowerCase().startsWith('ro'), true);
    assert.equal(snap.languages.find((l) => l.language === 'ro')?.muted, true);
    assert.equal(snap.languages.find((l) => l.language === 'en')?.muted, false);

    for (let i = 0; i < 6; i++) service.pump();
    assert.equal(transport.tracks.get('ro')?.frames.length ?? 0, 0, 'muted language publishes nothing');
    assert.ok((transport.tracks.get('en')?.frames.length ?? 0) > 0);
    await service.stop();
  });
});

describe('LiveService timing', () => {
  it('measures the engine’s delay from speech onset to first translated audio', async () => {
    const clock = new FakeClock();
    const engine = new MockEngine({ clock, delayMs: 100, outputRatio: 1, outputSampleRate: 24000, speechThreshold: 0, detectedLanguage: 'ro-RO' });
    const transport = new MockTransport();
    const service = new LiveService({ churchId: 'ch_1', engine, transport, sourceCandidates: ['ro', 'nb'], now: () => clock.now() });
    await service.start();
    await service.addConsumer('en', 'dev-1', 'listener');
    assert.equal(service.snapshot().languages[0]?.latencyMs, null, 'nothing measured before anyone speaks');

    await clock.advance(1000);
    transport.pushMic(new Int16Array(1600).fill(8000)); // 100 ms of clearly audible speech
    await clock.advance(500);

    assert.equal(service.snapshot().languages[0]?.latencyMs, 100);
    await service.stop();
  });

  it('marks the audio every two seconds while a language is being sent', async () => {
    const clock = new FakeClock();
    const engine = new MockEngine({ clock, delayMs: 100, outputRatio: 1, outputSampleRate: 24000, speechThreshold: 0, detectedLanguage: 'ro-RO' });
    const marks: { language: string; seq: number; atMs: number }[] = [];
    const service = new LiveService({
      churchId: 'ch_1',
      engine,
      transport: new MockTransport(),
      sourceCandidates: ['ro', 'nb'],
      now: () => clock.now(),
      events: { onMark: (m) => marks.push(m) },
    });
    await service.start();
    await service.addConsumer('en', 'dev-1', 'listener');
    for (let i = 0; i < 201; i++) {
      service.pump(); // one 20 ms frame
      await clock.advance(20);
    }
    assert.deepEqual(
      marks.map((m) => [m.language, m.seq, m.atMs]),
      [
        ['en', 1, 0],
        ['en', 2, 2000],
        ['en', 3, 4000],
      ],
    );
    await service.stop();
  });
});

describe('LiveService song pause', () => {
  it('stops sending the microphone to the engine while paused (after a short silence) and resumes at once', async () => {
    const { engine, transport, service, states } = make();
    const sent: Buffer[] = [];
    const openSession = engine.openSession.bind(engine);
    engine.openSession = async (options, listener) => {
      const session = await openSession(options, listener);
      const sendAudio = session.sendAudio.bind(session);
      session.sendAudio = (buf: Buffer) => {
        sent.push(buf);
        sendAudio(buf);
      };
      return session;
    };
    await service.start();
    await service.addConsumer('en', 'dev-1', 'listener');
    const loud = () => new Int16Array(1600).fill(8000); // 100 ms

    transport.pushMic(loud());
    assert.equal(sent.length, 1);

    service.setSongPause({ song: true, paused: true });
    assert.deepEqual(service.snapshot().songPause, { song: true, paused: true });
    assert.deepEqual(states.at(-1)?.songPause, { song: true, paused: true });
    // One second of silence closes the sentence that was cut off; then nothing.
    for (let i = 0; i < 30; i++) transport.pushMic(loud());
    const flushed = sent.slice(1);
    assert.equal(flushed.length, 10);
    assert.ok(flushed.every((b) => b.every((byte) => byte === 0)));

    service.setSongPause({ song: true, paused: false });
    transport.pushMic(loud());
    assert.equal(sent.length, 12);
    assert.ok(sent.at(-1)?.some((byte) => byte !== 0));
    await service.stop();
  });
});

describe('LiveService fixing the delay', () => {
  it('jumps a language to the live edge on request', async () => {
    const { service } = make();
    await service.start();
    await service.addConsumer('en', 'dev-1', 'listener');
    assert.equal(service.jumpToLive('en'), 0); // nothing queued
    assert.equal(service.jumpToLive('fr'), null); // not translated
    await service.stop();
  });

  it('restarts a language\'s engine session, keeping its consumers and track', async () => {
    const clock = new FakeClock();
    const engine = new CountingEngine({ clock, delayMs: 100, outputRatio: 1, outputSampleRate: 24000, speechThreshold: 0, detectedLanguage: 'ro-RO' });
    const transport = new MockTransport();
    const service = new LiveService({ churchId: 'ch_1', engine, transport, sourceCandidates: ['ro', 'nb'], now: () => clock.now() });
    await service.start();
    await service.addConsumer('en', 'dev-1', 'listener');
    await clock.advance(1000);
    transport.pushMic(new Int16Array(1600).fill(8000));
    await clock.advance(500);
    assert.equal(service.snapshot().languages[0]?.latencyMs, 100);
    const track = transport.tracks.get('en');

    assert.equal(await service.restartLanguage('en'), true);
    assert.equal(engine.opened, 2);
    assert.equal(engine.closed, 1, 'the slow session is closed');
    const lang = service.snapshot().languages.find((l) => l.language === 'en');
    assert.ok(lang);
    assert.equal(lang.active, true);
    assert.equal(lang.consumers, 1);
    assert.equal(lang.latencyMs, null, 'measured afresh');
    assert.equal(transport.tracks.get('en'), track);
    assert.equal(track?.closed, false);
    assert.equal(await service.restartLanguage('fr'), false);
    await service.stop();
  });

  it('a listener joining during a restart waits for it instead of opening a second engine', async () => {
    const { clock } = make();
    const engine = new CountingEngine({ clock, delayMs: 100, outputRatio: 1, outputSampleRate: 24000, speechThreshold: 0 });
    const transport = new MockTransport();
    const service = new LiveService({ churchId: 'ch_1', engine, transport, sourceCandidates: ['ro', 'nb'] });
    await service.start();
    await service.addConsumer('en', 'dev-1', 'listener');
    const restart = service.restartLanguage('en');
    const join = service.addConsumer('en', 'dev-2', 'listener');
    assert.equal(await restart, true);
    await join;
    assert.equal(engine.opened, 2);
    assert.equal(engine.closed, 1);
    assert.equal(service.snapshot().languages[0]?.consumers, 2);
    await service.stop();
  });

  it('a language whose first start failed can be started by a restart, track included', async () => {
    const { clock } = make();
    const engine = new CountingEngine({ clock, delayMs: 100, outputRatio: 1, outputSampleRate: 24000, speechThreshold: 0 });
    const transport = new MockTransport();
    const service = new LiveService({ churchId: 'ch_1', engine, transport, sourceCandidates: ['ro', 'nb'] });
    await service.start();
    engine.failNext = true;
    await assert.rejects(service.addConsumer('en', 'dev-1', 'listener'));
    assert.equal(service.snapshot().languages[0]?.active, false);
    assert.equal(transport.tracks.has('en'), false);
    assert.equal(await service.restartLanguage('en'), true);
    assert.equal(service.snapshot().languages[0]?.active, true);
    assert.equal(transport.tracks.has('en'), true);
    await service.stop();
  });

  it('after a failed restart the language can be restarted again', async () => {
    const { clock } = make();
    const engine = new CountingEngine({ clock, delayMs: 100, outputRatio: 1, outputSampleRate: 24000, speechThreshold: 0 });
    const transport = new MockTransport();
    const service = new LiveService({ churchId: 'ch_1', engine, transport, sourceCandidates: ['ro', 'nb'] });
    await service.start();
    await service.addConsumer('en', 'dev-1', 'listener');
    engine.failNext = true;
    assert.equal(await service.restartLanguage('en'), false);
    assert.equal(service.snapshot().languages[0]?.active, false);
    assert.equal(await service.restartLanguage('en'), true);
    assert.equal(service.snapshot().languages[0]?.active, true);
    await service.stop();
  });

});

describe('LiveService chosen voices', () => {
  it('runs one engine session and track per voice a language is heard in, and passes the text on once', async () => {
    const { clock, engine, service, transport, texts } = make();
    const opened: { target: string; voice: string | undefined }[] = [];
    const open = engine.openSession.bind(engine);
    engine.openSession = (options, listener) => {
      opened.push({ target: options.target, voice: options.voice });
      return open(options, listener);
    };
    await service.start();
    await service.addConsumer('en', 'dev-1', 'listener');
    await service.addConsumer('en', 'dev-2', 'listener', 'Charon');
    await service.addConsumer('en', 'dev-3', 'listener', 'Charon');

    assert.deepEqual(opened, [
      { target: 'en', voice: undefined },
      { target: 'en', voice: 'Charon' },
    ]);
    assert.ok(transport.tracks.has('en'));
    assert.ok(transport.tracks.has('en_Charon'));
    const man = service.snapshot().languages.find((l) => l.voice === 'Charon');
    assert.equal(man?.language, 'en');
    assert.equal(man.consumers, 2);

    transport.pushMic(micFrame(100));
    await clock.advance(200);
    assert.equal(texts.filter((t) => t.language === 'en').length, 1, 'both voices translate the same words; readers get them once');

    // The last listener of a voice leaving closes that voice only.
    service.removeConsumer('en', 'dev-2', 'Charon');
    service.removeConsumer('en', 'dev-3', 'Charon');
    assert.equal(transport.tracks.get('en_Charon')?.closed, true);
    assert.equal(transport.tracks.get('en')?.closed, false);
    await service.stop();
  });

  it('keeps the text going from another voice when the default voice is not in use', async () => {
    const { clock, service, transport, texts } = make();
    await service.start();
    await service.addConsumer('en', 'dev-1', 'listener', 'Charon');
    transport.pushMic(micFrame(100));
    await clock.advance(200);
    assert.equal(texts.filter((t) => t.language === 'en').length, 1);
    await service.stop();
  });
});

describe('LiveService fixing the delay of a chosen voice', () => {
  it('restarts the man\'s-voice session of a language on its own, keeping its track and voice', async () => {
    const { clock } = make();
    const engine = new CountingEngine({ clock, delayMs: 100, outputRatio: 1, outputSampleRate: 24000, speechThreshold: 0 });
    const voices: (string | undefined)[] = [];
    const open = engine.openSession.bind(engine);
    engine.openSession = (options, listener) => {
      voices.push(options.voice);
      return open(options, listener);
    };
    const transport = new MockTransport();
    const service = new LiveService({ churchId: 'ch_1', engine, transport, sourceCandidates: ['ro', 'nb'] });
    await service.start();
    await service.addConsumer('en', 'dev-1', 'listener');
    await service.addConsumer('en', 'dev-2', 'listener', 'Charon');
    const track = transport.tracks.get('en_Charon');

    assert.equal(await service.restartLanguage('en', 'Charon'), true);
    assert.deepEqual(voices, [undefined, 'Charon', 'Charon']);
    assert.equal(engine.closed, 1, 'only the man\'s-voice session was replaced');
    assert.equal(transport.tracks.get('en_Charon'), track);
    assert.equal(service.jumpToLive('en', 'Charon'), 0);
    await service.stop();
  });
});
