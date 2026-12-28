import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { LiveConnectParameters } from '@google/genai';
import { GeminiLiveTranslateEngine, MAX_PENDING_AUDIO_MS, RECONNECT_WARN_AFTER, reconnectDelayMs, type LiveSession } from './gemini.ts';
import type { SessionEvent } from '../types.ts';

/** One fake Live WebSocket: the test opens, fails or closes it. */
interface FakeSocket {
  readonly params: LiveConnectParameters;
  readonly sent: string[];
  closed: boolean;
  open(): void;
  fail(message: string): void;
  serverClose(code: number, reason: string): void;
  message(m: Record<string, unknown>): void;
}

function fakeLive() {
  const sockets: FakeSocket[] = [];
  /** When true, new sockets open by themselves; otherwise the test opens or fails them. */
  let autoOpen = true;
  const connectLive = (params: LiveConnectParameters): Promise<LiveSession> =>
    new Promise((resolve, reject) => {
      const sent: string[] = [];
      const session: LiveSession = {
        sendRealtimeInput: (input) => {
          const data = (input as { audio?: { data?: string } }).audio?.data;
          if (data !== undefined) sent.push(data);
        },
        close: () => {
          socket.closed = true;
        },
      };
      const socket: FakeSocket = {
        params,
        sent,
        closed: false,
        open: () => {
          params.callbacks.onopen?.();
          resolve(session);
        },
        fail: (message) => {
          reject(new Error(message));
        },
        serverClose: (code, reason) => {
          params.callbacks.onclose?.({ code, reason } as CloseEvent);
        },
        message: (m) => {
          params.callbacks.onmessage(m as never);
        },
      };
      sockets.push(socket);
      if (autoOpen) socket.open();
    });
  return {
    sockets,
    connectLive,
    setAutoOpen: (v: boolean) => {
      autoOpen = v;
    },
  };
}

const settle = async (): Promise<void> => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
};

async function open(options: { autoOpenReconnects?: boolean; instructions?: string } = {}) {
  const live = fakeLive();
  const waits: number[] = [];
  const events: SessionEvent[] = [];
  const engine = new GeminiLiveTranslateEngine({
    connectLive: live.connectLive,
    sleep: (ms) => {
      waits.push(ms);
      return Promise.resolve();
    },
    random: () => 0.5, // no jitter
    connectTimeoutMs: 1_000_000,
  });
  const session = await engine.openSession({ target: 'en', sourceCandidates: ['ro', 'nb'], ...(options.instructions !== undefined ? { instructions: options.instructions } : {}) }, (e) => events.push(e));
  live.setAutoOpen(options.autoOpenReconnects ?? true);
  return { live, waits, events, session };
}

const chunk = (ms: number, fill = 1) => Buffer.alloc((16_000 * 2 * ms) / 1000, fill);

describe('Gemini engine: reconnecting (C5)', () => {
  it('waits longer after each failure, with jitter, up to 30 s', () => {
    const b = { baseMs: 1000, maxMs: 30_000, jitter: 0.2 };
    assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map((n) => reconnectDelayMs(n, b, () => 0.5)), [1000, 2000, 4000, 8000, 16000, 30000, 30000]);
    assert.equal(reconnectDelayMs(1, b, () => 0), 800);
    assert.equal(reconnectDelayMs(1, b, () => 1), 1200);
  });

  it('does not give up: it keeps trying until the server answers, warning the team on the way', async () => {
    const { live, waits, events } = await open({ autoOpenReconnects: false });
    live.sockets[0]?.serverClose(1011, 'internal error');
    await settle();
    for (let i = 1; i <= 5; i++) {
      live.sockets[i]?.fail('network unreachable');
      await settle();
    }
    live.sockets[6]?.open();
    await settle();

    assert.equal(live.sockets.length, 7, 'one first connection and six attempts');
    assert.deepEqual(waits, [1000, 2000, 4000, 8000, 16000]);
    assert.ok(events.some((e) => e.type === 'reconnect'));
    const warnings = events.filter((e) => e.type === 'error' && e.message.includes('still not reconnected'));
    assert.equal(warnings.length, 1, `warned once, after ${String(RECONNECT_WARN_AFTER)} failures`);
    const first = warnings[0];
    assert.equal(first?.type === 'error' ? first.reconnectFailures : undefined, RECONNECT_WARN_AFTER, 'the warning carries the count, so the team can be alerted');
  });

  it('GEMINI-SAVE does not try again once the prepaid credit is spent', async () => {
    const spent = 'Your prepayment credits are depleted. Please go to AI Studio at https://ai.studio/projects to manage your project and bi';
    const dropped = await open();
    dropped.live.sockets[0]?.serverClose(1011, spent);
    await settle();
    assert.equal(dropped.live.sockets.length, 1, 'no reconnect after the drop');
    assert.deepEqual(dropped.waits, []);

    // It runs out while a reconnect is under way: that attempt is the last one.
    const during = await open({ autoOpenReconnects: false });
    during.live.sockets[0]?.serverClose(1011, 'internal error');
    await settle();
    during.live.sockets[1]?.fail(`Live connection closed before setup completed (code 1011): ${spent}`);
    await settle();
    assert.equal(during.live.sockets.length, 2);
    assert.deepEqual(during.waits, []);
    const last = during.events.filter((e) => e.type === 'drop').at(-1);
    assert.match(last?.type === 'drop' ? last.reason : '', /prepayment credits are depleted/, 'the service hears why');
  });

  it('acts on a close only from the current socket, so a goAway is followed by one reconnect, not two', async () => {
    const { live, events } = await open();
    live.sockets[0]?.message({ goAway: { timeLeft: '5s' } });
    await settle();
    assert.equal(live.sockets.length, 2);
    const old = live.sockets[0];
    assert.ok(old);
    assert.equal(old.closed, true, 'the old socket is closed by us');
    old.serverClose(1000, 'going away'); // its late close arrives
    await settle();
    assert.equal(live.sockets.length, 2, 'no second reconnect');
    assert.equal(events.filter((e) => e.type === 'drop').length, 0);
  });

  it('keeps only the last 3 s of microphone audio while disconnected, and sends it once back', async () => {
    const { live, session, events } = await open({ autoOpenReconnects: false });
    live.sockets[0]?.serverClose(1011, 'internal error');
    await settle();
    for (let i = 0; i < 100; i++) session.sendAudio(chunk(100)); // 10 s of audio during the outage
    live.sockets[1]?.open();
    await settle();
    const resent = live.sockets[1]?.sent ?? [];
    const resentMs = resent.reduce((sum, b64) => sum + Buffer.from(b64, 'base64').length / 32, 0);
    assert.ok(resentMs <= MAX_PENDING_AUDIO_MS && resentMs >= MAX_PENDING_AUDIO_MS - 100, `resent ${String(resentMs)} ms`);
    assert.ok(events.some((e) => e.type === 'note' && e.text.includes('dropped 7000 ms')));
  });

  it('stops trying once the session is closed', async () => {
    const { live, session } = await open({ autoOpenReconnects: false });
    live.sockets[0]?.serverClose(1011, 'internal error');
    await settle();
    await session.close();
    live.sockets[1]?.fail('network unreachable');
    await settle();
    assert.equal(live.sockets.length, 2, 'no attempt after close');
  });

  it('closes a socket that opens after the session was closed', async () => {
    const { live, session } = await open({ autoOpenReconnects: false });
    live.sockets[0]?.serverClose(1011, 'internal error');
    await settle();
    await session.close();
    live.sockets[1]?.open();
    await settle();
    assert.equal(live.sockets[1]?.closed, true);
  });
});

describe('Gemini engine: long services (H7)', () => {
  it('asks for context compression, so a session is not ended after 15 minutes', async () => {
    const { live } = await open();
    assert.deepEqual(live.sockets[0]?.params.config?.contextWindowCompression, { slidingWindow: {} });
  });

  it('drops the setting for later connections if the server refuses it', async () => {
    const { live, events } = await open();
    live.sockets[0]?.serverClose(1007, 'Invalid JSON payload received. Unknown name "contextWindowCompression"');
    await settle();
    assert.equal(live.sockets[1]?.params.config?.contextWindowCompression, undefined);
    assert.ok(events.some((e) => e.type === 'note' && e.text.includes('refused context compression')));
  });
});

describe('Gemini engine: the church glossary (H8)', () => {
  it('sends the session instructions as the system instruction, on every connection', async () => {
    const { live } = await open({ instructions: 'church glossary: Duhul Sfânt → the Holy Spirit' });
    assert.equal(live.sockets[0]?.params.config?.systemInstruction, 'church glossary: Duhul Sfânt → the Holy Spirit');
    live.sockets[0].serverClose(1011, 'internal error');
    await settle();
    assert.equal(live.sockets[1]?.params.config?.systemInstruction, 'church glossary: Duhul Sfânt → the Holy Spirit', 'kept on reconnect');
  });

  it('sends none without instructions', async () => {
    const { live } = await open();
    assert.equal(live.sockets[0]?.params.config?.systemInstruction, undefined);
  });

  it('drops the instruction for later connections if the server refuses it, keeping compression', async () => {
    const { live, events } = await open({ instructions: 'glossary' });
    live.sockets[0]?.serverClose(1007, 'Invalid JSON payload received. Unknown name "systemInstruction"');
    await settle();
    assert.equal(live.sockets[1]?.params.config?.systemInstruction, undefined);
    assert.deepEqual(live.sockets[1]?.params.config?.contextWindowCompression, { slidingWindow: {} });
    assert.ok(events.some((e) => e.type === 'note' && e.text.includes('refused the system instruction')));
  });
});
