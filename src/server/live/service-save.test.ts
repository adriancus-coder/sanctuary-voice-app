/**
 * GEMINI-SAVE: what the service sends to the engines, and keeps open, when
 * nobody speaks; what it counts; and what it does when Google's credit is spent.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MockEngine } from '../../engine-test/mock-engine.ts';
import { FakeClock } from '../../engine-test/fake-clock.ts';
import type { EngineSession, SessionListener, SessionOptions } from '../../engine-test/types.ts';
import { LiveService, NO_SONG_PAUSE, type LiveServiceOptions, type ServiceSnapshot } from './service.ts';
import { MockTransport } from './transport.ts';
import { CLOSE_AFTER_SILENCE_MS } from './silence.ts';
import type { LiveEventInput } from './event-log.ts';

const FRAME_MS = 100;
/** One 100 ms frame whose samples all have this value, so it can be recognised when it is sent. */
const frame = (value: number): Int16Array => new Int16Array(1600).fill(value);
const VOICE = 8000;

/** An engine that keeps the first sample of every frame each session is sent. */
class RecordingEngine extends MockEngine {
  readonly sent: number[][] = [];
  /** When each of those frames was sent. */
  readonly sentAt: number[][] = [];
  now: () => number = () => 0;
  open = 0;
  override async openSession(options: SessionOptions, listener: SessionListener): Promise<EngineSession> {
    const session = await super.openSession(options, listener);
    const mine: number[] = [];
    this.sent.push(mine);
    const times: number[] = [];
    this.sentAt.push(times);
    this.open++;
    return {
      outputSampleRate: session.outputSampleRate,
      sendAudio: (pcm) => {
        mine.push(pcm.readInt16LE(0));
        times.push(this.now());
      },
      finish: () => session.finish(),
      close: () => {
        this.open--;
        return session.close();
      },
    };
  }
}

function make(options: Partial<LiveServiceOptions> = {}) {
  const engine = new RecordingEngine({ clock: new FakeClock(), outputSampleRate: 24000, speechThreshold: 2 });
  const transport = new MockTransport();
  const events: LiveEventInput[] = [];
  const states: ServiceSnapshot[] = [];
  let now = 1_000_000;
  engine.now = () => now;
  const retries: (() => void)[] = [];
  const service = new LiveService({
    churchId: 'ch_1',
    engine,
    transport,
    sourceCandidates: ['ro'],
    lingerMs: 0,
    now: () => now,
    schedule: (fn) => {
      retries.push(fn);
      return () => {
        const at = retries.indexOf(fn);
        if (at >= 0) retries.splice(at, 1);
      };
    },
    ...options,
    events: { onEvent: (e) => events.push(e), onState: (s) => states.push(s), ...options.events },
  });
  return {
    engine,
    transport,
    service,
    events,
    states,
    retries,
    /** Time passes with this on the microphone: `value` for every 100 ms. */
    speak: (value: number | ((i: number) => number), ms: number) => {
      for (let i = 0; i < ms / FRAME_MS; i++) {
        now += FRAME_MS;
        transport.pushMic(frame(typeof value === 'number' ? value : value(i)));
        service.pump();
      }
    },
    kinds: () => events.map((e) => e.kind),
  };
}

/** Quiet room noise, numbered so that a frame can be told from the next (all far under the threshold). */
const noise = (i: number): number => (i % 100) + 1;
const gateEvents = (events: readonly LiveEventInput[]) => events.filter((e) => e.kind === 'silence_gate').map((e) => [e.code, e.detail]);

describe('SILENCE-GENTLE modes', () => {
  for (const [mode, stopS, bufferS] of [['light', 10, 3], ['normal', 5, 2]] as const) {
    it(`${mode}: stops after ${String(stopS)} s of quiet, keeps ${String(bufferS)} s, and sends them at real-time pace before the live audio`, async () => {
      const { engine, service, speak, events } = make({ silenceMode: mode });
      await service.start();
      await service.addConsumer('en', 'a', 'listener');
      await service.addConsumer('ru', 'b', 'listener');
      speak(VOICE, 1000);
      assert.equal(service.silenceGateOpen, true);
      speak(noise, 20_000);
      const quietSent = stopS * 10 - 1;
      for (const sent of engine.sent) assert.equal(sent.length, 10 + quietSent, 'the voice, then the quiet until the gate closed');
      assert.equal(service.silenceGateOpen, false);

      // Somebody speaks for 30 s: every frame of it is told from the next.
      speak((i) => VOICE + i, 30_000);
      assert.equal(service.silenceGateOpen, true);
      const kept = bufferS * 10;
      const expected = [...Array.from({ length: kept }, (_, i) => noise(200 - kept + i)), ...Array.from({ length: 300 }, (_, i) => VOICE + i)];
      for (const [n, sent] of engine.sent.entries()) {
        const before = 10 + quietSent;
        assert.deepEqual(sent.slice(before), expected, 'what came just before, then live: nothing lost, nothing out of order');
        const times = engine.sentAt[n]?.slice(before) ?? [];
        const start = times[0] ?? 0;
        // The kept audio: one 100 ms frame every 100 ms.
        for (let k = 1; k <= kept; k++) assert.equal((times[k] ?? 0) - (times[k - 1] ?? 0), 100, `kept frame ${String(k)}`);
        // Afterwards never more than two frames at a time, until it is live again.
        const perTick = new Map<number, number>();
        for (const at of times) perTick.set(at, (perTick.get(at) ?? 0) + 1);
        assert.ok(Math.max(...perTick.values()) <= 2, 'no burst');
        const caughtUp = [...perTick].filter(([, count]) => count === 2).at(-1)?.[0] ?? 0;
        assert.ok(caughtUp - start <= bufferS * 5000 + 700, 'live again after about 5 times the kept audio');
      }
      assert.deepEqual(gateEvents(events), [
        ['closed', `quiet=${String(stopS)}s buffer=${String(bufferS * 1000)}ms`],
        ['open', `quiet=20s buffer=${String(bufferS * 1000)}ms`],
      ]);
      await service.stop();
    });

    it(`${mode}: a pause shorter than ${String(stopS)} s is sent whole, as it comes`, async () => {
      const { engine, service, speak, events } = make({ silenceMode: mode });
      await service.start();
      await service.addConsumer('en', 'a', 'listener');
      speak(VOICE, 500);
      speak(1, stopS * 1000 - 500);
      speak(VOICE, 500);
      assert.equal(engine.sent[0]?.length, stopS * 10 + 5);
      assert.deepEqual(gateEvents(events), []);
      await service.stop();
    });
  }

  it('light is the default', async () => {
    const { engine, service, speak } = make();
    await service.start();
    await service.addConsumer('en', 'a', 'listener');
    speak(VOICE, 100);
    speak(1, 60_000);
    assert.equal(engine.sent[0]?.length, 1 + 99);
    await service.stop();
  });

  it('off: everything is sent as it comes, and nothing is closed however long it is quiet', async () => {
    const { engine, service, speak, events } = make({ silenceMode: 'off' });
    await service.start();
    await service.addConsumer('en', 'a', 'listener');
    speak(VOICE, 1000);
    speak(1, 2 * CLOSE_AFTER_SILENCE_MS);
    speak(VOICE, 1000);
    assert.equal(engine.open, 1);
    assert.equal(engine.sent[0]?.length, 20 + (2 * CLOSE_AFTER_SILENCE_MS) / 100);
    assert.deepEqual(events.filter((e) => e.kind.startsWith('silence_')), []);
    await service.stop();
  });

  it('a change is followed at once; switched off after the 5 minutes, the sessions open again', async () => {
    const { engine, service, speak, events } = make();
    await service.start();
    await service.addConsumer('en', 'a', 'listener');
    speak(VOICE, 100);
    speak(1, 7000);
    service.setSilenceMode('normal');
    speak(1, 100);
    assert.deepEqual(gateEvents(events), [['closed', 'quiet=7s buffer=2000ms']]);
    speak(1, CLOSE_AFTER_SILENCE_MS);
    assert.equal(engine.open, 0);
    service.setSilenceMode('off');
    await new Promise((resolve) => setImmediate(resolve));
    speak(1, 5000);
    assert.equal(engine.open, 1);
    assert.equal(service.silenceGateOpen, true);
    assert.ok((engine.sent[1]?.length ?? 0) >= 50, 'and the quiet is sent');
    await service.stop();
  });

  it('quiet again while the kept audio is still being sent: it all goes out, in order', async () => {
    const { engine, service, speak } = make({ silenceMode: 'normal' });
    await service.start();
    await service.addConsumer('en', 'a', 'listener');
    speak(VOICE, 100);
    speak(noise, 10_000);
    const before = engine.sent[0]?.length ?? 0;
    speak(VOICE, 200);
    speak(noise, 10_000);
    const kept = Array.from({ length: 20 }, (_, i) => noise(80 + i));
    assert.deepEqual(engine.sent[0]?.slice(before), [...kept, VOICE, VOICE, ...Array.from({ length: 49 }, (_, i) => noise(i))]);
    await service.stop();
  });
});

describe('GEMINI-SAVE silence and songs', () => {
  it('a song keeps its own pause: one second of silence, nothing during it, live at once after it', async () => {
    const { engine, service, speak } = make();
    await service.start();
    await service.addConsumer('en', 'a', 'listener');
    speak(VOICE, 500);
    speak(7, 15_000); // held back: must not come out after the song
    const before = engine.sent[0]?.length ?? 0;
    service.setSongPause({ song: true, paused: true });
    speak(VOICE, 60_000);
    assert.deepEqual(engine.sent[0]?.slice(before), Array<number>(10).fill(0));
    service.setSongPause(NO_SONG_PAUSE);
    speak(5, 100);
    speak(VOICE, 100);
    assert.deepEqual(engine.sent[0].slice(before + 10), [5, VOICE]);
    await service.stop();
  });
});

describe('GEMINI-SAVE Google credit spent', () => {
  const SPENT = 'Live connection closed before setup completed (code 1011): Your prepayment credits are depleted. Please go to AI Studio';

  it('stops after the first refusal and opens again only when the team presses Restart', async () => {
    const { engine, service, retries, kinds, states } = make();
    await service.start();
    engine.failOpens = SPENT;
    await service.addConsumer('en', 'a', 'listener');
    assert.equal(engine.opens.length, 1);
    assert.equal(retries.length, 0, 'no retry is waiting');
    assert.equal(service.halted, true);
    assert.equal(states.at(-1)?.halted, true, 'every page is told');
    // Another phone, another language: Google is not asked again.
    await service.addConsumer('en', 'b', 'listener');
    await service.addConsumer('ru', 'c', 'listener');
    assert.equal(engine.opens.length, 1);
    assert.deepEqual(
      service.diagnostics().map((d) => [d.language, d.state, d.problem?.code]),
      [
        ['en', 'error', 'credits'],
        ['ru', 'error', 'credits'],
      ],
    );
    assert.equal(kinds().filter((k) => k === 'credits_out').length, 1);

    // Restart before the top-up: refused, and quiet again.
    assert.equal(await service.resume(), false);
    assert.equal(service.halted, true);
    assert.equal(retries.length, 0);
    const asked = engine.opens.length;
    // Topped up.
    engine.failOpens = null;
    assert.equal(engine.opens.length, asked);
    assert.equal(await service.resume(), true);
    assert.equal(service.halted, false);
    assert.deepEqual(service.diagnostics().map((d) => d.state), ['running', 'running']);
    await service.stop();
  });

  it('credit that runs out in the middle closes the refused session; one still open goes on', async () => {
    const { engine, service, retries } = make();
    await service.start();
    await service.addConsumer('en', 'a', 'listener');
    await service.addConsumer('ru', 'b', 'listener');
    engine.opens[0]?.emit({ type: 'drop', reason: 'closed by server (1011 Your prepayment credits are depleted.)', code: 1011 });
    assert.equal(engine.opens[0]?.closed, true);
    assert.equal(service.halted, true);
    assert.deepEqual(service.diagnostics().map((d) => d.state), ['error', 'running']);
    assert.equal(retries.length, 0);
    // The operator's "fix the delay" on that language is a Restart too.
    assert.equal(await service.restartLanguage('en'), true);
    assert.equal(service.halted, false);
    assert.equal(engine.opens.length, 3, 'only the closed one is opened again');
    await service.stop();
  });

  it('a retry already waiting for another reason is dropped too', async () => {
    const { engine, service, retries } = make();
    await service.start();
    engine.failOpens = 'timeout';
    await service.addConsumer('en', 'a', 'listener');
    assert.equal(retries.length, 1);
    engine.failOpens = SPENT;
    await service.addConsumer('ru', 'b', 'listener');
    assert.equal(retries.length, 0);
    await service.stop();
  });
});

describe('GEMINI-SAVE long silence', () => {
  it('closes every session after 5 minutes without a voice and opens them again at the next word, losing none of it', async () => {
    assert.equal(CLOSE_AFTER_SILENCE_MS, 5 * 60_000);
    const { engine, transport, service, speak, events, states } = make();
    await service.start();
    await service.addConsumer('en', 'a', 'listener');
    await service.addConsumer('ru', 'b', 'listener');
    speak(VOICE, 1000);
    speak(1, CLOSE_AFTER_SILENCE_MS - 1000);
    assert.equal(engine.open, 2, 'not before 5 minutes');
    speak(1, 1000);
    assert.equal(engine.open, 0);
    assert.equal(states.at(-1)?.waitingForVoice, true);
    assert.deepEqual(states.at(-1)?.languages.map((l) => [l.language, l.consumers, l.active]), [['en', 1, false], ['ru', 1, false]], 'the listeners stay');
    assert.deepEqual(service.diagnostics().map((d) => d.state), ['waiting', 'waiting']);

    // Somebody opens the page meanwhile: still nothing is paid for.
    await service.addConsumer('nb', 'c', 'listener');
    speak(1, 60_000);
    assert.equal(engine.opens.length, 2);

    // Google takes a second to open; the first words are kept.
    engine.holdOpens = true;
    speak((i) => i + 1, 4000);
    speak((i) => VOICE + i, 1000);
    assert.equal(engine.opens.length, 5, 'all three open, once');
    assert.equal(service.snapshot().waitingForVoice, false);
    engine.releaseOpens();
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(engine.sent.slice(2), [[], [], []], 'not in one burst');
    speak((i) => VOICE + 10 + i, 1000);
    assert.deepEqual(engine.sent.slice(2).map((s) => s.length), [10, 10, 10], 'one second of audio in one second');
    speak((i) => VOICE + 20 + i, 29_000);
    const expected = [...Array.from({ length: 30 }, (_, i) => 11 + i), ...Array.from({ length: 310 }, (_, i) => VOICE + i)];
    assert.deepEqual(engine.sent.slice(2), [expected, expected, expected], 'the 3 seconds before, the words said while opening, then live');
    assert.equal(transport.opened.length, 3, 'the same tracks go on: phones did not have to reconnect');
    assert.deepEqual(events.filter((e) => e.kind === 'silence_close' || e.kind === 'silence_reopen').map((e) => [e.kind, e.detail]), [['silence_close', 'sessions=2'], ['silence_reopen', 'sessions=3']]);
    await service.stop();
  });

  it('a song on screen is no silence, and the 5 minutes start again after it', async () => {
    const { engine, service, speak } = make();
    await service.start();
    await service.addConsumer('en', 'a', 'listener');
    speak(VOICE, 1000);
    service.setSongPause({ song: true, paused: true });
    speak(1, 2 * CLOSE_AFTER_SILENCE_MS);
    assert.equal(engine.open, 1);
    service.setSongPause(NO_SONG_PAUSE);
    speak(1, CLOSE_AFTER_SILENCE_MS - 1000);
    assert.equal(engine.open, 1);
    speak(1, 2000);
    assert.equal(engine.open, 0);
    await service.stop();
  });

  it('closes too when no microphone frames arrive at all; the team can open it again by hand', async () => {
    let now = 1_000_000;
    const { engine, service } = make({ now: () => now });
    await service.start();
    await service.addConsumer('en', 'a', 'listener');
    now += CLOSE_AFTER_SILENCE_MS;
    service.pump();
    assert.equal(engine.open, 0);
    // The team's Restart counts as somebody being there.
    assert.equal(await service.restartLanguage('en'), true);
    assert.equal(engine.open, 1);
    await service.stop();
  });
});

describe('GEMINI-SAVE what is counted', () => {
  it('counts the audio really sent to an open session: not the silence, not a session that is reconnecting', async () => {
    const sent = new Map<string, number>();
    const { engine, service, speak } = make({
      events: {
        onAudioSent: (e) => {
          sent.set(e.language, (sent.get(e.language) ?? 0) + e.ms);
        },
      },
    });
    await service.start();
    await service.addConsumer('en', 'a', 'listener');
    await service.addConsumer('ru', 'b', 'listener');
    speak(VOICE, 10_000);
    speak(1, 60_000); // 9.9 s of it are sent
    assert.deepEqual([...sent], [['en', 19_900], ['ru', 19_900]]);
    engine.opens[1]?.emit({ type: 'drop', reason: 'closed by server (1006 no reason)', code: 1006 });
    speak(VOICE, 20_000); // and the 3 s kept before it
    assert.deepEqual([...sent], [['en', 42_900], ['ru', 19_900]]);
    await service.stop();
  });
});
