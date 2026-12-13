import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createLiveKitTransport, type LiveKitTransportDeps } from './transport-livekit.ts';
import { createLogger } from '../logger.ts';
import type { MediaTransport } from './transport.ts';

/**
 * A stand-in for `@livekit/rtc-node` with just what the worker touches, so the
 * rejoin and microphone-promotion paths run without a LiveKit server.
 */
type Handler = (...args: unknown[]) => void;
interface Frame {
  data: Int16Array;
  sampleRate: number;
  channels: number;
  samplesPerChannel: number;
}

class FakeTrack {
  readonly kind = 1;
  readonly #queue: Frame[] = [];
  #ended = false;
  #wake: (() => void) | null = null;
  push(samples: number[]): void {
    const data = Int16Array.from(samples);
    this.#queue.push({ data, sampleRate: 16_000, channels: 1, samplesPerChannel: data.length });
    this.#wake?.();
  }
  end(): void {
    this.#ended = true;
    this.#wake?.();
  }
  async *frames(): AsyncGenerator<Frame> {
    for (;;) {
      const next = this.#queue.shift();
      if (next) {
        yield next;
        continue;
      }
      if (this.#ended) return;
      await new Promise<void>((resolve) => (this.#wake = resolve));
      this.#wake = null;
    }
  }
}

interface World {
  rooms: FakeRoom[];
  failConnects: number;
  sources: FakeSource[];
}

class FakeSource {
  closed = false;
  readonly captured: Int16Array[] = [];
  constructor(world: World) {
    world.sources.push(this);
  }
  captureFrame(frame: Frame): Promise<void> {
    this.captured.push(frame.data);
    return Promise.resolve();
  }
  close(): Promise<void> {
    this.closed = true;
    return Promise.resolve();
  }
}

class FakeRoom {
  readonly #handlers = new Map<string, Handler[]>();
  readonly published: { name: string; sid: string; source: FakeSource; unpublished: boolean }[] = [];
  disconnected = false;
  readonly #world: World;
  constructor(world: World) {
    this.#world = world;
    world.rooms.push(this);
  }
  on(event: string, handler: Handler): void {
    this.#handlers.set(event, [...(this.#handlers.get(event) ?? []), handler]);
  }
  emit(event: string, ...args: unknown[]): void {
    for (const h of this.#handlers.get(event) ?? []) h(...args);
  }
  connect(): Promise<void> {
    if (this.#world.failConnects > 0) {
      this.#world.failConnects--;
      return Promise.reject(new Error('signal connection failed'));
    }
    return Promise.resolve();
  }
  disconnect(): Promise<void> {
    this.disconnected = true;
    this.emit('disconnected', 'CLIENT_INITIATED');
    return Promise.resolve();
  }
  readonly localParticipant = {
    publishTrack: (track: { name: string; source: FakeSource }): Promise<{ sid: string }> => {
      const sid = `TR_${String(this.#world.rooms.indexOf(this))}_${String(this.published.length)}`;
      this.published.push({ name: track.name, sid, source: track.source, unpublished: false });
      return Promise.resolve({ sid });
    },
    unpublishTrack: (sid: string): Promise<void> => {
      const p = this.published.find((x) => x.sid === sid);
      if (p) p.unpublished = true;
      return Promise.resolve();
    },
  };
}

function fakeRtc(world: World): NonNullable<LiveKitTransportDeps['loadRtc']> {
  const mod = {
    Room: class extends FakeRoom {
      constructor() {
        super(world);
      }
    },
    AudioSource: class extends FakeSource {
      constructor() {
        super(world);
      }
    },
    AudioStream: class {
      readonly #track: FakeTrack;
      constructor(track: FakeTrack) {
        this.#track = track;
      }
      [Symbol.asyncIterator](): AsyncGenerator<Frame> {
        return this.#track.frames();
      }
    },
    AudioFrame: class {
      readonly data: Int16Array;
      constructor(data: Int16Array) {
        this.data = data;
      }
    },
    LocalAudioTrack: { createAudioTrack: (name: string, source: FakeSource) => ({ name, source }) },
    TrackPublishOptions: class {
      readonly options: unknown;
      constructor(options: unknown) {
        this.options = options;
      }
    },
    RoomEvent: {
      TrackSubscribed: 'trackSubscribed',
      TrackUnsubscribed: 'trackUnsubscribed',
      Reconnecting: 'reconnecting',
      Reconnected: 'reconnected',
      Disconnected: 'disconnected',
    },
    TrackKind: { KIND_AUDIO: 1 },
    TrackSource: { SOURCE_MICROPHONE: 2 },
  };
  return () => Promise.resolve(mod as unknown as Awaited<ReturnType<NonNullable<LiveKitTransportDeps['loadRtc']>>>);
}

const config = { url: 'wss://example.livekit.cloud', apiKey: 'devkey', apiSecret: 'secret-which-is-long-enough-xx' };

async function settle(): Promise<void> {
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
}

function setup(extra: Partial<LiveKitTransportDeps> = {}): {
  world: World;
  transport: MediaTransport;
  delays: number[];
  lines: string[];
} {
  const world: World = { rooms: [], failConnects: 0, sources: [] };
  const delays: number[] = [];
  const lines: string[] = [];
  const transport = createLiveKitTransport({
    config,
    churchId: 'ch_1',
    log: createLogger({ level: 'debug', write: (line) => lines.push(line) }),
    loadRtc: fakeRtc(world),
    random: () => 0.5,
    sleep: (ms) => {
      delays.push(ms);
      return Promise.resolve();
    },
    ...extra,
  });
  return { world, transport, delays, lines };
}

function room(world: World, i: number): FakeRoom {
  const r = world.rooms[i];
  assert.ok(r, `room ${String(i)} exists`);
  return r;
}

describe('LiveKit worker transport: rejoining the room', () => {
  it('rejoins with backoff after an unexpected disconnect and publishes the open tracks again', async () => {
    const { world, transport, delays, lines } = setup();
    const ro = await transport.openTrack('ro', 24_000);
    const en = await transport.openTrack('en', 24_000);
    en.close();
    const first = room(world, 0);
    assert.deepEqual(
      first.published.map((p) => p.name),
      ['tr_ro', 'tr_en'],
    );

    world.failConnects = 3;
    first.emit('disconnected', 'SIGNAL_CLOSE');
    await settle();

    // Three failed rejoins, then the fourth works: 1 s, 2 s, 4 s, 8 s (no jitter at random 0.5).
    assert.deepEqual(delays, [1000, 2000, 4000, 8000]);
    assert.equal(world.rooms.length, 5);
    const rejoined = room(world, 4);
    assert.deepEqual(
      rejoined.published.map((p) => p.name),
      ['tr_ro'],
      'only the still-open track is published again',
    );
    assert.equal(lines.filter((l) => l.includes('could not rejoin')).length, 3);
    assert.ok(lines.some((l) => l.includes('"level":"error"') && l.includes('could not rejoin')), 'the third failure is logged as an error');
    assert.ok(lines.some((l) => l.includes('rejoined the room')));

    // Frames now go to the new source.
    ro.writeFrame(Int16Array.from([1, 2, 3]));
    await settle();
    assert.equal(rejoined.published[0]?.source.captured.length, 1);
    assert.equal(first.published[0]?.source.closed, true, 'the old source is released');
  });

  it('drops frames while it is out of the room instead of sending them nowhere', async () => {
    let release: () => void = () => undefined;
    const held = setup({
      sleep: () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    });
    const ro = await held.transport.openTrack('ro', 24_000);
    const first = room(held.world, 0);
    first.emit('disconnected', 'SIGNAL_CLOSE');
    ro.writeFrame(Int16Array.from([5]));
    await settle();
    assert.equal(first.published[0]?.source.captured.length, 0);
    release();
    await settle();
    ro.writeFrame(Int16Array.from([6]));
    await settle();
    assert.equal(room(held.world, 1).published[0]?.source.captured.length, 1);
  });

  it('a track opened while rejoining waits for the new room', async () => {
    let release: () => void = () => undefined;
    const { world, transport } = setup({
      sleep: () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    });
    await transport.openMic();
    room(world, 0).emit('disconnected', 'SIGNAL_CLOSE');
    const opening = transport.openTrack('nb', 24_000);
    await settle();
    assert.equal(world.rooms.length, 1);
    release();
    await opening;
    assert.deepEqual(
      room(world, 1).published.map((p) => p.name),
      ['tr_nb'],
    );
  });

  it('does not rejoin after close(), even when the close itself reports a disconnect', async () => {
    const { world, transport, delays } = setup();
    await transport.openTrack('ro', 24_000);
    await transport.close();
    await settle();
    assert.equal(room(world, 0).disconnected, true);
    assert.deepEqual(delays, []);
    assert.equal(world.rooms.length, 1);
  });

  it('stops a rejoin that is waiting when the transport closes', async () => {
    let release: () => void = () => undefined;
    const { world, transport } = setup({
      sleep: () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    });
    await transport.openTrack('ro', 24_000);
    room(world, 0).emit('disconnected', 'SIGNAL_CLOSE');
    await settle();
    await transport.close();
    release();
    await settle();
    assert.equal(world.rooms.length, 1, 'no new room after close');
  });

  it('a failed first join is tried again by the next caller', async () => {
    const { world, transport } = setup();
    world.failConnects = 1;
    await assert.rejects(transport.openMic(), /signal connection failed/);
    await transport.openMic();
    assert.equal(world.rooms.length, 2);
  });
});

describe('LiveKit worker transport: the operator microphone', () => {
  it('reads one mic, keeps a second as standby and promotes it when the first ends', async () => {
    const { world, transport, lines } = setup();
    const mic = await transport.openMic();
    const got: number[] = [];
    mic.onFrame((pcm) => got.push(pcm[0] ?? -1));
    const r = room(world, 0);
    const a = new FakeTrack();
    const b = new FakeTrack();
    r.emit('trackSubscribed', a);
    r.emit('trackSubscribed', b);
    a.push([1]);
    b.push([100]);
    await settle();
    assert.deepEqual(got, [1], 'the standby mic is not mixed in');

    a.end();
    await settle();
    b.push([101]);
    await settle();
    assert.deepEqual(got, [1, 100, 101], 'the standby takes over at once');
    assert.ok(lines.some((l) => l.includes('switching to the standby')));
  });

  it('does not promote a standby mic that was unsubscribed meanwhile', async () => {
    const { world, transport } = setup();
    const mic = await transport.openMic();
    const got: number[] = [];
    mic.onFrame((pcm) => got.push(pcm[0] ?? -1));
    const r = room(world, 0);
    const a = new FakeTrack();
    const b = new FakeTrack();
    r.emit('trackSubscribed', a);
    r.emit('trackSubscribed', b);
    r.emit('trackUnsubscribed', b);
    b.push([100]);
    a.end();
    await settle();
    assert.deepEqual(got, []);
    // A later mic is read normally.
    const c = new FakeTrack();
    r.emit('trackSubscribed', c);
    c.push([7]);
    await settle();
    assert.deepEqual(got, [7]);
  });

  it('after a rejoin the mic republished into the new room is read', async () => {
    const { world, transport } = setup();
    const mic = await transport.openMic();
    const got: number[] = [];
    mic.onFrame((pcm) => got.push(pcm[0] ?? -1));
    const old = new FakeTrack();
    room(world, 0).emit('trackSubscribed', old);
    await settle();
    room(world, 0).emit('disconnected', 'SIGNAL_CLOSE');
    await settle();
    const fresh = new FakeTrack();
    room(world, 1).emit('trackSubscribed', fresh);
    fresh.push([9]);
    old.push([1]);
    await settle();
    assert.deepEqual(got, [9], 'frames come from the new room only');
  });
});
