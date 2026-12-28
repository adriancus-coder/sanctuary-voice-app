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
