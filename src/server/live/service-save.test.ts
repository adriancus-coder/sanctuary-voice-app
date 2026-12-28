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
import { CLOSE_AFTER_SILENCE_MS, PREROLL_MS, STOP_SENDING_AFTER_MS } from './silence.ts';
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
    speak((i) => i + 1, 2000);
    speak((i) => VOICE + i, 1000);
    assert.equal(engine.opens.length, 5, 'all three open, once');
    assert.equal(service.snapshot().waitingForVoice, false);
    engine.releaseOpens();
    await new Promise((resolve) => setImmediate(resolve));
    speak(VOICE + 10, 100);
    const expected = [11, 12, 13, 14, 15, 16, 17, 18, 19, 20, ...Array.from({ length: 11 }, (_, i) => VOICE + i)];
    assert.deepEqual(engine.sent.slice(2), [expected, expected, expected], 'the second before, the words said while opening, then live');
    assert.equal(transport.opened.length, 3, 'the same tracks go on: phones did not have to reconnect');
    assert.deepEqual(events.filter((e) => e.kind.startsWith('silence_')).map((e) => [e.kind, e.detail]), [['silence_close', 'sessions=2'], ['silence_reopen', 'sessions=3']]);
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
    speak(1, 60_000); // 2.9 s of it are sent
    assert.deepEqual([...sent], [['en', 12_900], ['ru', 12_900]]);
    engine.opens[1]?.emit({ type: 'drop', reason: 'closed by server (1006 no reason)', code: 1006 });
    speak(VOICE, 1000); // and the second kept before it
    assert.deepEqual([...sent], [['en', 14_900], ['ru', 12_900]]);
    await service.stop();
  });
});
