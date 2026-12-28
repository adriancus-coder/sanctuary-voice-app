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
import { PREROLL_MS, STOP_SENDING_AFTER_MS } from './silence.ts';
import type { LiveEventInput } from './event-log.ts';

const FRAME_MS = 100;
/** One 100 ms frame whose samples all have this value, so it can be recognised when it is sent. */
const frame = (value: number): Int16Array => new Int16Array(1600).fill(value);
const VOICE = 8000;

/** An engine that keeps the first sample of every frame each session is sent. */
class RecordingEngine extends MockEngine {
  readonly sent: number[][] = [];
  open = 0;
  override async openSession(options: SessionOptions, listener: SessionListener): Promise<EngineSession> {
    const session = await super.openSession(options, listener);
    const mine: number[] = [];
    this.sent.push(mine);
    this.open++;
    return {
      outputSampleRate: session.outputSampleRate,
      sendAudio: (pcm) => {
        mine.push(pcm.readInt16LE(0));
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

describe('GEMINI-SAVE no silence to the engines', () => {
  it('stops sending after 3 s of quiet, and sends the last second first when voice returns', async () => {
    assert.equal(STOP_SENDING_AFTER_MS, 3_000);
    assert.equal(PREROLL_MS, 1_000);
    const { engine, service, speak } = make();
    await service.start();
    await service.addConsumer('en', 'a', 'listener');
    await service.addConsumer('ru', 'b', 'listener');
    speak(VOICE, 1000);
    // Room noise under the threshold, numbered so the kept second can be told.
    speak((i) => i + 1, 9_000);
    for (const sent of engine.sent) {
      assert.equal(sent.length, 10 + 29, 'the voice, then the quiet up to 3 s');
    }
    speak(VOICE, 200);
    for (const sent of engine.sent) {
      assert.deepEqual(sent.slice(39), [81, 82, 83, 84, 85, 86, 87, 88, 89, 90, VOICE, VOICE], 'one second of what came just before, in order, then live');
    }
    assert.equal(engine.open, 2, 'the sessions stayed open');
    await service.stop();
  });

  it('a pause shorter than 3 s is sent whole', async () => {
    const { engine, service, speak } = make();
    await service.start();
    await service.addConsumer('en', 'a', 'listener');
    speak(VOICE, 500);
    speak(1, 2500);
    speak(VOICE, 500);
    assert.equal(engine.sent[0]?.length, 35);
    await service.stop();
  });

  it('a song keeps its own pause: one second of silence, nothing during it, live at once after it', async () => {
    const { engine, service, speak } = make();
    await service.start();
    await service.addConsumer('en', 'a', 'listener');
    speak(VOICE, 500);
    speak(7, 10_000); // held back: must not come out after the song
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
