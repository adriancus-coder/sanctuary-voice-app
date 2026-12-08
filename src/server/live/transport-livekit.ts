/**
 * The production media transport: the server-side LiveKit "worker" that joins the
 * church's room, subscribes to the operator's microphone track and publishes one
 * translated audio track per language.
 *
 * It uses `@livekit/rtc-node` (LiveKit's server-side WebRTC client, a native
 * addon). The package is loaded on first use, so everything else (and every
 * test, which drives `MockTransport`) runs without touching it.
 *
 * The app's state, text, commands and diagnostics do NOT travel over LiveKit;
 * only audio does (see realtime.ts and livekit.ts).
 */
import type { AudioFrame, AudioSource, RemoteTrack, Room } from '@livekit/rtc-node';
import { INPUT_SAMPLE_RATE } from '../../engine-test/types.ts';
import type { Logger } from '../logger.ts';
import { mintToken, roomName, trackName, type LiveKitConfig } from './livekit.ts';
import type { MediaTransport, MicStream, TrackSink } from './transport.ts';

type LiveKitRtcModule = typeof import('@livekit/rtc-node');
/** The fields of a received frame this adapter reads. */
type AudioFrameLike = Pick<AudioFrame, 'data' | 'sampleRate' | 'channels' | 'samplesPerChannel'>;

/** Speech needs little: 32 kbit/s Opus per language keeps a listener under 15 MB an hour. */
const TRACK_BITRATE = 32_000n;

async function loadRtc(): Promise<LiveKitRtcModule> {
  try {
    return await import('@livekit/rtc-node');
  } catch (cause) {
    throw new Error('The LiveKit media transport could not load "@livekit/rtc-node" (run `npm install`; it needs a supported platform).', { cause });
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
  #room: Room | null = null;
  #connect: Promise<void> | null = null;
  readonly #sources = new Map<string, AudioSource>();
  #micHandlers: ((pcm: Int16Array) => void)[] = [];
  /** The operator track currently being read as the microphone. */
  #activeMic: RemoteTrack | null = null;

  constructor(deps: LiveKitTransportDeps) {
    this.#deps = deps;
  }

  async #ensureConnected(): Promise<{ rtc: LiveKitRtcModule; room: Room }> {
    this.#connect ??= this.#doConnect();
    await this.#connect;
    if (!this.#rtc || !this.#room) throw new Error('LiveKit transport failed to connect.');
    return { rtc: this.#rtc, room: this.#room };
  }

  async #doConnect(): Promise<void> {
    const rtc = await loadRtc();
    const room = new rtc.Room();
    const minted = await mintToken(this.#deps.config, { churchId: this.#deps.churchId, identity: 'worker', role: 'worker', name: 'Translator' });
    const { churchId, log } = this.#deps;
    // Only the team's operator may publish into the room, so a subscribed audio track is the microphone.
    room.on(rtc.RoomEvent.TrackSubscribed, (track) => {
      if (track.kind === rtc.TrackKind.KIND_AUDIO) void this.#readMic(rtc, track);
    });
    room.on(rtc.RoomEvent.Reconnecting, () => {
      log.warn('livekit worker reconnecting', { churchId });
    });
    room.on(rtc.RoomEvent.Reconnected, () => {
      log.info('livekit worker reconnected', { churchId });
    });
    room.on(rtc.RoomEvent.Disconnected, (reason) => {
      log.warn('livekit worker disconnected', { churchId, reason: String(reason) });
    });
    await room.connect(minted.url, minted.token, { autoSubscribe: true, dynacast: false });
    this.#rtc = rtc;
    this.#room = room;
    log.info('livekit worker connected', { churchId, room: roomName(churchId) });
  }

  async #readMic(rtc: LiveKitRtcModule, track: RemoteTrack): Promise<void> {
    // One microphone at a time. If a second operator device also publishes, its
    // frames must not be interleaved with the first's: it is ignored until the
    // first one ends.
    if (this.#activeMic !== null) {
      this.#deps.log.warn('a second microphone was published and is ignored', { churchId: this.#deps.churchId });
      return;
    }
    this.#activeMic = track;
    // The library hands the frames over already in the engine's format (16 kHz mono).
    const stream = new rtc.AudioStream(track, { sampleRate: INPUT_SAMPLE_RATE, numChannels: 1 });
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
    const { churchId, log } = this.#deps;
    const source = new rtc.AudioSource(sampleRate, 1);
    const track = rtc.LocalAudioTrack.createAudioTrack(trackName(language), source);
    const options = new rtc.TrackPublishOptions({
      source: rtc.TrackSource.SOURCE_MICROPHONE,
      // No discontinuous transmission: a listener must hear the pause, not a cut.
      dtx: false,
      audioEncoding: { maxBitrate: TRACK_BITRATE },
    });
    const publication = await room.localParticipant?.publishTrack(track, options);
    this.#sources.set(language, source);
    return {
      language,
      sampleRate,
      writeFrame: (pcm) => {
        const frame = new rtc.AudioFrame(pcm, sampleRate, 1, pcm.length);
        source.captureFrame(frame).catch((err: unknown) => {
          log.warn('livekit captureFrame failed', { churchId, language, error: String(err) });
        });
      },
      close: () => {
        this.#sources.delete(language);
        const sid = publication?.sid;
        const ended = sid !== undefined && room.localParticipant ? room.localParticipant.unpublishTrack(sid) : Promise.resolve();
        ended
          .then(() => source.close())
          .catch((err: unknown) => {
            log.warn('livekit track close failed', { churchId, language, error: String(err) });
          });
      },
    };
  }

  async close(): Promise<void> {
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
