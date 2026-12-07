/**
 * The production media transport: the server-side LiveKit "worker" that joins the
 * church's room, subscribes to the operator's microphone track and publishes one
 * translated audio track per language.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * NOT EXERCISED IN THIS ENVIRONMENT. There are no LiveKit credentials here and
 * `@livekit/rtc-node` (a native/WebRTC addon) is not installed, so this adapter
 * has not been run against a live room. It is written against the documented
 * `@livekit/rtc-node` v0.13 API (Room / AudioSource / LocalAudioTrack /
 * AudioFrame / AudioStream) and is loaded by a guarded dynamic import, so the
 * server builds, typechecks and runs — and every test drives `MockTransport`
 * instead — whether or not the package is present. Installing the package and
 * pointing LIVEKIT_* at a real project is required to verify it end to end.
 * ──────────────────────────────────────────────────────────────────────────
 *
 * The app's state, text, commands and diagnostics do NOT travel over LiveKit;
 * only audio does (see realtime.ts and livekit.ts).
 */
import { INPUT_SAMPLE_RATE } from '../../engine-test/types.ts';
import type { Logger } from '../logger.ts';
import { mintToken, roomName, trackName, type LiveKitConfig } from './livekit.ts';
import type { MediaTransport, MicStream, TrackSink } from './transport.ts';

/** The subset of `@livekit/rtc-node` this adapter uses, typed locally since the package may be absent. */
interface AudioFrameLike {
  readonly data: Int16Array;
  readonly sampleRate: number;
  readonly channels: number;
  readonly samplesPerChannel: number;
}
interface AudioSourceLike {
  captureFrame(frame: AudioFrameLike): Promise<void>;
  close?(): void;
}
interface LocalAudioTrackLike {
  readonly sid?: string;
}
interface RoomLike {
  connect(url: string, token: string, options?: { autoSubscribe?: boolean; dynacast?: boolean }): Promise<void>;
  disconnect(): Promise<void>;
  on(event: string, handler: (...args: readonly unknown[]) => void): void;
  readonly localParticipant?: {
    publishTrack(track: LocalAudioTrackLike, options?: unknown): Promise<unknown>;
  };
}
interface AudioStreamLike extends AsyncIterable<AudioFrameLike> {
  close?(): void;
}
interface LiveKitRtcModule {
  readonly Room: new () => RoomLike;
  readonly AudioSource: new (sampleRate: number, channels: number) => AudioSourceLike;
  readonly LocalAudioTrack: { createAudioTrack(name: string, source: AudioSourceLike): LocalAudioTrackLike };
  readonly AudioFrame: new (data: Int16Array, sampleRate: number, channels: number, samplesPerChannel: number) => AudioFrameLike;
  readonly AudioStream: new (track: unknown) => AudioStreamLike;
  readonly RoomEvent: Record<string, string>;
}

async function loadRtc(): Promise<LiveKitRtcModule> {
  // Non-literal specifier so the type checker does not require the module to be
  // present at build time; the guarded failure below is the only place a missing
  // package is observed, with an actionable message.
  const specifier = '@livekit/rtc-node';
  try {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
    const mod = await import(specifier);
    return mod as LiveKitRtcModule;
  } catch (cause) {
    throw new Error(
      'LiveKit media transport needs the "@livekit/rtc-node" package, which is not installed. Run `npm install @livekit/rtc-node` to enable live audio.',
      { cause },
    );
  }
}

/** Downmix to mono and resample (linear) to 16 kHz, the rate the engine expects. */
function toEngineMono16k(frame: AudioFrameLike): Int16Array {
  const { data, channels, samplesPerChannel, sampleRate } = frame;
  const mono = new Float32Array(samplesPerChannel);
  for (let i = 0; i < samplesPerChannel; i++) {
    let sum = 0;
    for (let c = 0; c < channels; c++) sum += data[i * channels + c] ?? 0;
    mono[i] = sum / channels;
  }
  if (sampleRate === INPUT_SAMPLE_RATE) {
    const out = new Int16Array(samplesPerChannel);
    for (let i = 0; i < samplesPerChannel; i++) out[i] = Math.round(mono[i] ?? 0);
    return out;
  }
  const ratio = INPUT_SAMPLE_RATE / sampleRate;
  const outLen = Math.max(1, Math.round(samplesPerChannel * ratio));
  const out = new Int16Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const src = i / ratio;
    const i0 = Math.floor(src);
    const i1 = Math.min(i0 + 1, samplesPerChannel - 1);
    const frac = src - i0;
    const s = (mono[i0] ?? 0) * (1 - frac) + (mono[i1] ?? 0) * frac;
    out[i] = Math.round(s);
  }
  return out;
}

export interface LiveKitTransportDeps {
  readonly config: LiveKitConfig;
  readonly churchId: string;
  readonly log: Logger;
  /** The identity of the operator whose published mic track the worker subscribes to. */
  readonly operatorIdentity?: string;
}

class LiveKitTransport implements MediaTransport {
  readonly #deps: LiveKitTransportDeps;
  #rtc: LiveKitRtcModule | null = null;
  #room: RoomLike | null = null;
  #connect: Promise<void> | null = null;
  readonly #sources = new Map<string, AudioSourceLike>();
  #micHandlers: ((pcm: Int16Array) => void)[] = [];
  /** The operator track currently being read as the microphone. */
  #activeMic: unknown = null;

  constructor(deps: LiveKitTransportDeps) {
    this.#deps = deps;
  }

  async #ensureConnected(): Promise<{ rtc: LiveKitRtcModule; room: RoomLike }> {
    this.#connect ??= this.#doConnect();
    await this.#connect;
    if (!this.#rtc || !this.#room) throw new Error('LiveKit transport failed to connect.');
    return { rtc: this.#rtc, room: this.#room };
  }

  async #doConnect(): Promise<void> {
    const rtc = await loadRtc();
    const room = new rtc.Room();
    const minted = await mintToken(this.#deps.config, { churchId: this.#deps.churchId, identity: 'worker', role: 'worker', name: 'Translator' });
    room.on(rtc.RoomEvent['TrackSubscribed'] ?? 'trackSubscribed', (...args) => {
      const track = args[0];
      void this.#readMic(rtc, track);
    });
    await room.connect(minted.url, minted.token, { autoSubscribe: true, dynacast: true });
    this.#rtc = rtc;
    this.#room = room;
    this.#deps.log.info('livekit worker connected', { churchId: this.#deps.churchId, room: roomName(this.#deps.churchId) });
  }

  async #readMic(rtc: LiveKitRtcModule, track: unknown): Promise<void> {
    // One microphone at a time. If a second operator device also publishes, its
    // frames must not be interleaved with the first's: it is ignored until the
    // first one ends.
    if (this.#activeMic !== null) {
      this.#deps.log.warn('a second microphone was published and is ignored', { churchId: this.#deps.churchId });
      return;
    }
    this.#activeMic = track;
    const stream = new rtc.AudioStream(track);
    try {
      for await (const frame of stream) {
        const pcm = toEngineMono16k(frame);
        for (const h of this.#micHandlers) h(pcm);
      }
    } catch (err) {
      this.#deps.log.warn('livekit mic stream ended', { churchId: this.#deps.churchId, error: String(err) });
    } finally {
      if (this.#activeMic === track) this.#activeMic = null;
    }
  }

  async openMic(): Promise<MicStream> {
    await this.#ensureConnected();
    return {
      onFrame: (handler) => {
        this.#micHandlers.push(handler);
      },
      close: () => {
        this.#micHandlers = [];
      },
    };
  }

  async openTrack(language: string, sampleRate: number): Promise<TrackSink> {
    const { rtc, room } = await this.#ensureConnected();
    const source = new rtc.AudioSource(sampleRate, 1);
    const track = rtc.LocalAudioTrack.createAudioTrack(trackName(language), source);
    await room.localParticipant?.publishTrack(track);
    this.#sources.set(language, source);
    return {
      language,
      sampleRate,
      writeFrame: (pcm) => {
        const frame = new rtc.AudioFrame(pcm, sampleRate, 1, pcm.length);
        source.captureFrame(frame).catch((err: unknown) => {
          this.#deps.log.warn('livekit captureFrame failed', { churchId: this.#deps.churchId, language, error: String(err) });
        });
      },
      close: () => {
        source.close?.();
        this.#sources.delete(language);
      },
    };
  }

  async close(): Promise<void> {
    for (const s of this.#sources.values()) s.close?.();
    this.#sources.clear();
    this.#micHandlers = [];
    try {
      await this.#room?.disconnect();
    } catch (err) {
      this.#deps.log.warn('livekit disconnect failed', { churchId: this.#deps.churchId, error: String(err) });
    }
    this.#room = null;
    this.#connect = null;
  }
}

export function createLiveKitTransport(deps: LiveKitTransportDeps): MediaTransport {
  return new LiveKitTransport(deps);
}
