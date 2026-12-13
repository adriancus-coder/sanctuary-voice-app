import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MockEngine } from '../../engine-test/mock-engine.ts';
import { FakeClock } from '../../engine-test/fake-clock.ts';
import { LiveService, type Scheduler, type ServiceSnapshot } from './service.ts';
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
    lingerMs: 0,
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

// ── Starting a language: consumers leaving mid-start, failures and retries ──

/** Retries run only when the test fires them. */
class ManualRetries {
  readonly waiting: { ms: number; fn: () => void; cancelled: boolean }[] = [];
  readonly schedule: Scheduler = (fn, ms) => {
    const entry = { ms, fn, cancelled: false };
    this.waiting.push(entry);
    return () => {
      entry.cancelled = true;
    };
  };
  /** Fires the oldest pending retry; returns its wait, or null when none is pending. */
  fireNext(): number | null {
    const entry = this.waiting.find((e) => !e.cancelled);
    if (!entry) return null;
    this.waiting.splice(this.waiting.indexOf(entry), 1);
    entry.fn();
    return entry.ms;
  }
  get pending(): number {
    return this.waiting.filter((e) => !e.cancelled).length;
  }
}

/** Lets every pending promise continuation run. */
const settle = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

function makeGated(lingerMs = 0) {
  const clock = new FakeClock();
  const engine = new MockEngine({ clock, delayMs: 100, outputRatio: 1, outputSampleRate: 24000, speechThreshold: 0, detectedLanguage: 'ro-RO' });
  const transport = new MockTransport();
  const retries = new ManualRetries();
  const notices: { language?: string; message: string; level: string }[] = [];
  const service = new LiveService({
    churchId: 'ch_1',
    engine,
    transport,
    sourceCandidates: ['ro', 'nb'],
    schedule: retries.schedule,
    startRetryMs: [2000, 5000, 15000, 30000],
    lingerMs,
    events: { onNotice: (n) => notices.push(n) },
  });
  return { clock, engine, transport, retries, notices, service };
}

const lang = (service: LiveService, code: string) => service.snapshot().languages.find((l) => l.language === code);

describe('LiveService: a consumer leaves while its language is starting (C4)', () => {
  it('closes the engine session that finishes opening after the last consumer left', async () => {
    const { engine, transport, service } = makeGated();
    await service.start();
    engine.holdOpens = true;
    const joining = service.addConsumer('en', 'dev-1', 'listener');
    await settle();
    service.removeConsumer('en', 'dev-1');
    engine.releaseOpens();
    await joining;
    await settle();

    assert.equal(engine.opens[0]?.closed, true, 'the late engine session is closed at once');
    assert.equal(transport.opened.length, 0, 'no track is published for nobody');
    assert.equal(service.snapshot().languages.length, 0);
    await service.stop();
  });

  it('closes the engine session and the track when the consumer leaves while the track opens', async () => {
    const { engine, transport, service } = makeGated();
    await service.start();
    transport.holdTracks = true;
    const joining = service.addConsumer('en', 'dev-1', 'listener');
    await settle();
    service.removeConsumer('en', 'dev-1');
    transport.releaseTracks();
    await joining;
    await settle();

    assert.equal(engine.opens[0]?.closed, true);
    assert.equal(transport.opened[0]?.record.closed, true, 'the late track is closed at once');
    await service.stop();
  });

  it('keeps the new session when someone joins again before the old start finished', async () => {
    const { engine, transport, service } = makeGated();
    await service.start();
    engine.holdOpens = true;
    const first = service.addConsumer('en', 'dev-1', 'listener');
    await settle();
    service.removeConsumer('en', 'dev-1');
    const second = service.addConsumer('en', 'dev-2', 'listener');
    await settle();
    engine.releaseOpens();
    await Promise.all([first, second]);
    await settle();

    assert.equal(engine.opens.length, 2);
    assert.equal(engine.opens[0]?.closed, true, 'the abandoned start is closed');
    assert.equal(engine.opens[1]?.closed, false, 'the current one runs');
    assert.equal(transport.opened.filter((t) => !t.record.closed).length, 1, 'one live track for the language, not two');
    assert.equal(lang(service, 'en')?.active, true);
    await service.stop();
    assert.ok(engine.opens.every((o) => o.closed), 'Stop closes the running one');
  });

  it('closes a session still opening when the service is stopped', async () => {
    const { engine, service } = makeGated();
    await service.start();
    engine.holdOpens = true;
    const joining = service.addConsumer('en', 'dev-1', 'listener');
    await settle();
    await service.stop();
    engine.releaseOpens();
    await joining;
    await settle();
    assert.equal(engine.opens[0]?.closed, true);
  });
});

describe('LiveService: an engine that keeps failing to reconnect (C5)', () => {
  it('shows the language as down after repeated failed reconnects and clears it once back', async () => {
    const { engine, notices, service } = makeGated();
    await service.start();
    await service.addConsumer('en', 'dev-1', 'listener');
    const session = engine.opens[0];
    assert.ok(session);
    session.emit({ type: 'drop', reason: 'socket closed' });
    assert.equal(lang(service, 'en')?.connected, false);
    assert.equal(lang(service, 'en')?.reconnectFailing, false, 'a short drop is not an alert');

    session.emit({ type: 'error', message: 'still not reconnected after 3 attempts; trying again', reconnectFailures: 3 });
    assert.equal(lang(service, 'en')?.reconnectFailing, true, 'the team sees the language is down');
    assert.equal(lang(service, 'en')?.active, true);
    assert.ok(notices.some((n) => n.language === 'en' && n.message.includes('after 3 attempts')));

    session.emit({ type: 'reconnect' });
    assert.equal(lang(service, 'en')?.connected, true);
    assert.equal(lang(service, 'en')?.reconnectFailing, false, 'cleared on recovery');
    await service.stop();
  });

  it('an ordinary engine error does not raise the alert', async () => {
    const { engine, service } = makeGated();
    await service.start();
    await service.addConsumer('en', 'dev-1', 'listener');
    engine.opens[0]?.emit({ type: 'error', message: 'some hiccup' });
    assert.equal(lang(service, 'en')?.reconnectFailing, false);
    await service.stop();
  });
});

describe('LiveService: a language that fails to start (C2)', () => {
  it('does not stay dead: it is retried with growing waits and starts once the engine answers', async () => {
    const { engine, retries, notices, service } = makeGated();
    await service.start();
    engine.failOpens = 'connect timed out';
    await service.addConsumer('en', 'dev-1', 'listener'); // resolves, does not throw

    assert.equal(lang(service, 'en')?.active, false);
    assert.equal(lang(service, 'en')?.startFailures, 1, 'the team sees the failure');
    assert.ok(notices.some((n) => n.language === 'en' && n.level === 'warn' && n.message.includes('connect timed out')));

    assert.equal(retries.fireNext(), 2000);
    await settle();
    assert.equal(lang(service, 'en')?.startFailures, 2);
    assert.equal(retries.fireNext(), 5000, 'the wait grows');
    await settle();

    engine.failOpens = null;
    assert.equal(retries.fireNext(), 15000);
    await settle();
    assert.equal(lang(service, 'en')?.active, true, 'running again without Stop/Start');
    assert.equal(lang(service, 'en')?.startFailures, 0);
    assert.equal(retries.pending, 0);
    await service.stop();
  });

  it('recovers from a start that hangs and then times out', async () => {
    const { engine, retries, service } = makeGated();
    await service.start();
    engine.holdOpens = true;
    const joining = service.addConsumer('en', 'dev-1', 'listener');
    await settle();
    engine.failHeldOpens('Gemini: WebSocket did not open within 30s');
    await joining;
    assert.equal(lang(service, 'en')?.startFailures, 1);
    engine.holdOpens = false;
    retries.fireNext();
    await settle();
    assert.equal(lang(service, 'en')?.active, true);
    await service.stop();
  });

  it('keeps retrying at the longest wait', async () => {
    const { engine, retries, service } = makeGated();
    await service.start();
    engine.failOpens = 'down';
    await service.addConsumer('en', 'dev-1', 'listener');
    const waits: (number | null)[] = [];
    for (let i = 0; i < 6; i++) {
      waits.push(retries.fireNext());
      await settle();
    }
    assert.deepEqual(waits, [2000, 5000, 15000, 30000, 30000, 30000]);
    await service.stop();
  });

  it('closes the engine session when the track fails to open', async () => {
    const { engine, transport, retries, service } = makeGated();
    await service.start();
    transport.failTracks = 'publish refused';
    await service.addConsumer('en', 'dev-1', 'listener');
    await settle();
    assert.equal(engine.opens[0]?.closed, true, 'no engine session is left running (and billed) without a track');
    assert.equal(retries.pending, 1);

    transport.failTracks = null;
    retries.fireNext();
    await settle();
    assert.equal(lang(service, 'en')?.active, true);
    await service.stop();
  });

  it('lets a new consumer join a failing language without a new attempt or an error', async () => {
    const { engine, retries, service } = makeGated();
    await service.start();
    engine.failOpens = 'down';
    await service.addConsumer('en', 'dev-1', 'listener');
    await service.addConsumer('en', 'dev-2', 'listener');
    assert.equal(engine.opens.length, 1, 'the second consumer waits for the scheduled retry');
    assert.equal(retries.pending, 1);
    await service.stop();
  });

  it('cancels the retry when the last consumer leaves, and when the service stops', async () => {
    const { engine, retries, service } = makeGated();
    await service.start();
    engine.failOpens = 'down';
    await service.addConsumer('en', 'dev-1', 'listener');
    service.removeConsumer('en', 'dev-1');
    assert.equal(retries.pending, 0);

    await service.addConsumer('nb', 'dev-2', 'listener');
    assert.equal(retries.pending, 1);
    await service.stop();
    assert.equal(retries.pending, 0);
    assert.equal(engine.opens.length, 2, 'nothing is opened after Stop');
  });
});

describe('LiveService: a language keeps running a while after its last consumer left (H1)', () => {
  it('does not close the engine when the only listener drops off and comes back within the grace period', async () => {
    const { engine, transport, retries, service } = makeGated(45_000);
    await service.start();
    await service.addConsumer('ru', 'dev-1', 'listener');
    service.removeConsumer('ru', 'dev-1');
    assert.equal(engine.opens[0]?.closed, false, 'still running during the grace period');
    assert.equal(lang(service, 'ru')?.consumers, 0);
    assert.equal(retries.pending, 1);

    await service.addConsumer('ru', 'dev-1', 'listener'); // the phone is back
    assert.equal(retries.pending, 0, 'the scheduled stop is cancelled');
    assert.equal(engine.opens.length, 1, 'no new engine session was needed');
    assert.equal(transport.opened.length, 1);
    await service.stop();
  });

  it('stops the language once the grace period passes with nobody back', async () => {
    const { engine, transport, retries, service } = makeGated(45_000);
    await service.start();
    await service.addConsumer('ru', 'dev-1', 'listener');
    service.removeConsumer('ru', 'dev-1');
    assert.equal(retries.fireNext(), 45_000);
    await settle();
    assert.equal(engine.opens[0]?.closed, true);
    assert.equal(transport.opened[0]?.record.closed, true);
    assert.equal(service.snapshot().languages.length, 0);
    await service.stop();
  });

  it('a stop during the grace period closes everything and leaves no timer behind', async () => {
    const { engine, retries, service } = makeGated(45_000);
    await service.start();
    await service.addConsumer('ru', 'dev-1', 'listener');
    service.removeConsumer('ru', 'dev-1');
    await service.stop();
    assert.equal(engine.opens[0]?.closed, true);
    assert.equal(retries.pending, 0);
  });

  it('a start that fails during the grace period is not retried once the grace period ends', async () => {
    const { engine, retries, service } = makeGated(45_000);
    await service.start();
    engine.failOpens = 'down';
    await service.addConsumer('ru', 'dev-1', 'listener'); // fails, retry scheduled
    service.removeConsumer('ru', 'dev-1'); // grace period scheduled
    assert.equal(retries.pending, 2);
    // The retry fires first: with nobody consuming it does not open anything.
    retries.fireNext();
    await settle();
    assert.equal(engine.opens.length, 1);
    retries.fireNext(); // grace ends
    await settle();
    assert.equal(retries.pending, 0);
    assert.equal(service.snapshot().languages.length, 0);
    await service.stop();
  });
});

describe('LiveService: a cap on languages running at once (C1)', () => {
  it('a stream past the cap waits, visibly, and starts by itself once another one stops', async () => {
    const clock = new FakeClock();
    const engine = new MockEngine({ clock, delayMs: 100, outputRatio: 1, outputSampleRate: 24000, speechThreshold: 0 });
    const notices: string[] = [];
    const service = new LiveService({ churchId: 'ch_1', engine, transport: new MockTransport(), sourceCandidates: ['ro', 'nb'], lingerMs: 0, maxSessions: 2, events: { onNotice: (n) => notices.push(n.message) } });
    await service.start();
    await service.addConsumer('en', 'a', 'listener');
    await service.addConsumer('ru', 'b', 'listener');
    await service.addConsumer('uk', 'c', 'listener');
    assert.equal(engine.opens.length, 2, 'no engine session past the cap');
    const uk = service.snapshot().languages.find((l) => l.language === 'uk');
    assert.equal(uk?.capped, true, 'the team and the listener see it waiting');
    assert.equal(uk.active, false);
    assert.ok(notices.some((m) => m.includes('the most allowed')));
    assert.equal(await service.restartLanguage('uk'), false, 'the fix button cannot jump the cap');

    await service.addConsumer('en', 'd', 'listener'); // a running language still takes consumers
    assert.equal(service.snapshot().languages.find((l) => l.language === 'en')?.consumers, 2);

    service.removeConsumer('ru', 'b');
    await settle();
    const after = service.snapshot().languages.find((l) => l.language === 'uk');
    assert.equal(after?.capped, false);
    assert.equal(after.active, true, 'started without the listener doing anything');
    assert.deepEqual(engine.opens.map((o) => o.target), ['en', 'ru', 'uk']);
    await service.stop();
  });

  it('counts each voice of a language as its own stream', async () => {
    const clock = new FakeClock();
    const engine = new MockEngine({ clock, delayMs: 100, outputRatio: 1, outputSampleRate: 24000, speechThreshold: 0 });
    const service = new LiveService({ churchId: 'ch_1', engine, transport: new MockTransport(), sourceCandidates: ['ro', 'nb'], lingerMs: 0, maxSessions: 2, events: {} });
    await service.start();
    await service.addConsumer('en', 'a', 'listener', 'Kore');
    await service.addConsumer('en', 'b', 'listener', 'Charon');
    await service.addConsumer('ru', 'c', 'listener', 'Kore');
    assert.deepEqual(
      service.snapshot().languages.map((l) => [l.language, l.voice, l.capped]),
      [
        ['en', 'Kore', false],
        ['en', 'Charon', false],
        ['ru', 'Kore', true],
      ],
    );
    await service.stop();
  });

  it('a stream kept only for its grace period gives its place to one with listeners', async () => {
    const clock = new FakeClock();
    const engine = new MockEngine({ clock, delayMs: 100, outputRatio: 1, outputSampleRate: 24000, speechThreshold: 0 });
    const service = new LiveService({ churchId: 'ch_1', engine, transport: new MockTransport(), sourceCandidates: ['ro', 'nb'], lingerMs: 45_000, schedule: () => () => undefined, maxSessions: 1, events: {} });
    await service.start();
    await service.addConsumer('en', 'a', 'listener');
    service.removeConsumer('en', 'a'); // lingering, holds the only place
    await service.addConsumer('ru', 'b', 'listener');
    assert.deepEqual(service.snapshot().languages.map((l) => [l.language, l.active]), [['ru', true]]);
    assert.equal(engine.opens[0]?.closed, true);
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
    await service.addConsumer('en', 'dev-1', 'listener'); // fails; an automatic retry is scheduled
    assert.equal(service.snapshot().languages[0]?.active, false);
    assert.equal(service.snapshot().languages[0]?.startFailures, 1);
    assert.equal(transport.tracks.has('en'), false);
    assert.equal(await service.restartLanguage('en'), true);
    assert.equal(service.snapshot().languages[0]?.active, true);
    assert.equal(transport.tracks.has('en'), true);
    assert.equal(service.snapshot().languages[0]?.startFailures, 0, 'the restart also ends the failing state');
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

describe('LiveService silence filter (H11)', () => {
  function quietService(holdMs = 15_000) {
    const clock = new FakeClock();
    // A huge speech threshold: the mock engine itself says nothing; output is sent by hand.
    const engine = new MockEngine({ clock, delayMs: 100, outputSampleRate: 24000, speechThreshold: 2 });
    const transport = new MockTransport();
    const texts: string[] = [];
    const sources: string[] = [];
    const notices: string[] = [];
    const service = new LiveService({
      churchId: 'ch_1',
      engine,
      transport,
      sourceCandidates: ['ro', 'nb'],
      lingerMs: 0,
      now: () => clock.now(),
      silence: { holdMs },
      events: { onText: (t) => texts.push(t.text), onSourceText: (t) => sources.push(t.text), onNotice: (n) => notices.push(n.message) },
    });
    const say = (ms: number, level = 8000) => {
      transport.pushMic(new Int16Array(Math.round((ms / 1000) * 16000)).fill(level));
    };
    const hush = (ms: number) => {
      say(ms, 0);
    };
    const queued = () => service.snapshot().languages.find((l) => l.language === 'en')?.lagMs ?? 0;
    return { clock, engine, transport, service, texts, sources, notices, say, hush, queued };
  }
  const audio = (ms: number) => ({ type: 'audio' as const, pcm: Buffer.alloc(Math.round((ms / 1000) * 24000) * 2), sampleRate: 24000 });

  it('passes the translation of speech, including what arrives seconds after the speaker stopped', async () => {
    const s = quietService();
    await s.service.start();
    await s.service.addConsumer('en', 'dev-1', 'listener');
    const emit = s.engine.opens[0]?.emit;
    assert.ok(emit);
    await s.clock.advance(20_000);
    s.say(2000);
    await s.clock.advance(4000); // the engine's delay
    emit(audio(500));
    emit({ type: 'text', text: 'Blessed are the meek', final: true });
    emit({ type: 'source_text', text: 'Fericiți cei blânzi', final: true });
    assert.ok(s.queued() > 0);
    assert.deepEqual(s.texts, ['Blessed are the meek']);
    assert.deepEqual(s.sources, ['Fericiți cei blânzi']);
    await s.service.stop();
  });

  it('drops audio and text the engine produces during a long quiet', async () => {
    const s = quietService();
    await s.service.start();
    await s.service.addConsumer('en', 'dev-1', 'listener');
    const emit = s.engine.opens[0]?.emit;
    assert.ok(emit);
    s.say(1000);
    for (let i = 0; i < 40; i++) {
      await s.clock.advance(1000);
      s.hush(1000); // a silent prayer: the room only
    }
    emit(audio(800));
    emit({ type: 'text', text: 'Thank you for watching', final: false });
    emit({ type: 'text', text: 'Thank you for watching.', final: true });
    emit({ type: 'source_text', text: 'Mulțumesc', final: true });
    assert.equal(s.queued(), 0, 'no invented audio queued');
    assert.deepEqual(s.texts, []);
    assert.deepEqual(s.sources, []);
    assert.ok(s.notices.some((n) => n.startsWith('silence filter: dropped audio')));

    // The pastor speaks again: the next turn passes.
    s.say(1000);
    await s.clock.advance(3000);
    emit(audio(500));
    emit({ type: 'text', text: 'Amen.', final: true });
    assert.ok(s.queued() > 0);
    assert.deepEqual(s.texts, ['Amen.']);
    await s.service.stop();
  });

  it('keeps a soft speaker with long pauses between sentences', async () => {
    const s = quietService();
    await s.service.start();
    await s.service.addConsumer('en', 'dev-1', 'listener');
    const emit = s.engine.opens[0]?.emit;
    assert.ok(emit);
    for (let sentence = 0; sentence < 5; sentence++) {
      s.say(1500, 150); // about −47 dBFS: soft, but above the −50 dBFS default
      for (let i = 0; i < 8; i++) {
        await s.clock.advance(1000);
        s.hush(1000);
      }
      emit({ type: 'text', text: `sentence ${String(sentence)}.`, final: true });
    }
    assert.equal(s.texts.length, 5);
    await s.service.stop();
  });

  it('does not treat the minutes of a song as silence when the translation resumes', async () => {
    const s = quietService();
    await s.service.start();
    await s.service.addConsumer('en', 'dev-1', 'listener');
    const emit = s.engine.opens[0]?.emit;
    assert.ok(emit);
    s.service.setSongPause({ song: true, paused: true });
    await s.clock.advance(180_000);
    s.service.setSongPause({ song: false, paused: false });
    await s.clock.advance(3000);
    emit({ type: 'text', text: 'Let us pray.', final: true });
    assert.deepEqual(s.texts, ['Let us pray.']);
    await s.service.stop();
  });

  it('passes everything when turned off', async () => {
    const s = quietService(0);
    await s.service.start();
    await s.service.addConsumer('en', 'dev-1', 'listener');
    const emit = s.engine.opens[0]?.emit;
    assert.ok(emit);
    await s.clock.advance(600_000);
    emit({ type: 'text', text: 'anything', final: true });
    assert.deepEqual(s.texts, ['anything']);
    await s.service.stop();
  });

  it('logs the microphone level once a minute', async () => {
    const s = quietService();
    await s.service.start();
    for (let i = 0; i < 61; i++) s.say(1000, i < 30 ? 30 : 3000);
    assert.ok(s.notices.some((n) => /^microphone level over the last minute: quietest second -61 dBFS, loudest -21 dBFS$/.test(n)), s.notices.join('\n'));
    await s.service.stop();
  });
});

describe('LiveService speaker languages (H10)', () => {
  it('mutes the usual speaker language from the start, and follows a change while running', async () => {
    const clock = new FakeClock();
    const engine = new MockEngine({ clock, speechThreshold: 2 });
    const service = new LiveService({ churchId: 'ch_1', engine, transport: new MockTransport(), sourceCandidates: ['ro'], lingerMs: 0 });
    await service.start();
    await service.addConsumer('ro', 'dev-ro', 'listener');
    await service.addConsumer('nb', 'dev-nb', 'listener');
    const muted = (l: string) => service.snapshot().languages.find((x) => x.language === l)?.muted;
    assert.equal(service.snapshot().source, 'ro');
    assert.equal(muted('ro'), true);
    assert.equal(muted('nb'), false);

    service.setSourceLanguages(['nb', 'ro']);
    assert.equal(service.snapshot().source, 'nb');
    assert.equal(muted('nb'), true);
    assert.equal(muted('ro'), false);
    await service.addConsumer('en', 'dev-en', 'listener');
    assert.deepEqual(service.sourceLanguages, ['nb', 'ro']);
    await service.stop();
  });
});
