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
import type { LiveEventInput } from './event-log.ts';
import type { AudioFrame, AudioSource, RemoteTrack, Room } from '@livekit/rtc-node';
import { reconnectDelayMs } from '../../engine-test/engines/gemini.ts';
import { INPUT_SAMPLE_RATE } from '../../engine-test/types.ts';
import type { Logger } from '../logger.ts';
import { ORIGINAL_TRACK, WORKER_IDENTITY } from '../../lib/voices.ts';
import { mintToken, roomName, trackName, type LiveKitConfig } from './livekit.ts';
import type { MediaTransport, MicStream, OriginalRelay, TrackSink } from './transport.ts';

type LiveKitRtcModule = typeof import('@livekit/rtc-node');
/** The fields of a received frame this adapter reads. */
type AudioFrameLike = Pick<AudioFrame, 'data' | 'sampleRate' | 'channels' | 'samplesPerChannel'>;

/** Speech needs little: 32 kbit/s Opus per language keeps a listener under 15 MB an hour. */
const TRACK_BITRATE = 32_000n;
/**
 * The original sound at songs is music: 64 kbit/s Opus, mono, at the rate the
 * operator's browser sends (48 kHz), so it is relayed without resampling.
 */
const ORIGINAL_BITRATE = 64_000n;
const ORIGINAL_SAMPLE_RATE = 48_000;
/**
 * The original must reach the phones as soon as it arrives, never wait behind a
 * second of queued sound: a short queue (the library's default is 1000 ms).
 */
const ORIGINAL_QUEUE_MS = 100;

/** How the worker waits between attempts to rejoin the room after a disconnect. */
const DEFAULT_RECONNECT_BACKOFF = { baseMs: 1000, maxMs: 30_000, jitter: 0.2 } as const;
/** Warn louder after this many failed rejoins in a row (and every 10th after). */
const RECONNECT_WARN_AFTER = 3;

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms).unref());
}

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
  /** LIVE-STATUS: the microphone joining or leaving, and this worker's own reconnects (event-log.ts). */
  readonly onEvent?: (event: LiveEventInput) => void;
  /** Test seams: the rtc module, the wait between rejoin attempts and its randomness. */
  readonly loadRtc?: () => Promise<LiveKitRtcModule>;
  readonly reconnectBackoff?: { baseMs: number; maxMs: number; jitter: number };
  readonly sleep?: (ms: number) => Promise<void>;
  readonly random?: () => number;
}

/** The original sound relayed while a song is on; one at a time. */
interface Original {
  source: AudioSource;
  sid: string | undefined;
  closed: boolean;
  /** The mic track being relayed right now. */
  reading: RemoteTrack | null;
}

/** One translated track the worker publishes, kept so it can be published again after a rejoin. */
interface Published {
  readonly language: string;
  readonly sampleRate: number;
  source: AudioSource;
  sid: string | undefined;
  closed: boolean;
}

class LiveKitTransport implements MediaTransport {
  readonly #deps: LiveKitTransportDeps;
  #rtc: LiveKitRtcModule | null = null;
  #room: Room | null = null;
  #connect: Promise<void> | null = null;
  readonly #published = new Set<Published>();
  #micHandlers: ((pcm: Int16Array) => void)[] = [];
  /** The operator track currently being read as the microphone. */
  #activeMic: RemoteTrack | null = null;
  /** Other operator mic tracks already subscribed, in arrival order: promoted when the active one ends. */
  #standby: RemoteTrack[] = [];
  /** Bumped by close(): a rejoin loop from before it stops. */
  #epoch = 0;
  /** The original sound, while a song is on. */
  #original: Original | null = null;

  constructor(deps: LiveKitTransportDeps) {
    this.#deps = deps;
  }

  #event(event: LiveEventInput): void {
    try {
      this.#deps.onEvent?.(event);
    } catch {
      /* the event log never breaks the media path */
    }
  }

  async #ensureConnected(): Promise<{ rtc: LiveKitRtcModule; room: Room }> {
    if (!this.#connect) {
      const attempt = this.#doConnect();
      this.#connect = attempt;
      // A failed first join is not remembered: the next caller (the service's own retry) tries again.
      attempt.catch(() => {
        if (this.#connect === attempt) this.#connect = null;
      });
    }
    await this.#connect;
    if (!this.#rtc || !this.#room) throw new Error('LiveKit transport failed to connect.');
    return { rtc: this.#rtc, room: this.#room };
  }

  async #doConnect(): Promise<void> {
    const rtc = await (this.#deps.loadRtc ?? loadRtc)();
    const room = new rtc.Room();
    const minted = await mintToken(this.#deps.config, { churchId: this.#deps.churchId, identity: WORKER_IDENTITY, role: 'worker', name: 'Translator' });
    const { churchId, log } = this.#deps;
    // Only the team's operator may publish into the room, so a subscribed audio track is the microphone.
    room.on(rtc.RoomEvent.TrackSubscribed, (track) => {
      if (room === this.#room && track.kind === rtc.TrackKind.KIND_AUDIO) void this.#readMic(rtc, track);
    });
    room.on(rtc.RoomEvent.TrackUnsubscribed, (track) => {
      this.#standby = this.#standby.filter((t) => t !== track);
    });
    let reconnectingAt: number | null = null;
    room.on(rtc.RoomEvent.Reconnecting, () => {
      log.warn('livekit worker reconnecting', { churchId });
      reconnectingAt = Date.now();
      this.#event({ kind: 'livekit_reconnecting', detail: 'server worker' });
    });
    room.on(rtc.RoomEvent.Reconnected, () => {
      log.info('livekit worker reconnected', { churchId });
      this.#event({ kind: 'livekit_reconnected', ms: reconnectingAt !== null ? Date.now() - reconnectingAt : null, detail: 'server worker' });
      reconnectingAt = null;
    });
    room.on(rtc.RoomEvent.Disconnected, (reason) => {
      // close() lets go of the room first, so only a disconnect it did not ask for gets here.
      if (room !== this.#room) return;
      log.warn('livekit worker disconnected, rejoining', { churchId, reason: String(reason) });
      this.#event({ kind: 'livekit_lost', code: String(reason), detail: 'server worker, rejoining' });
      this.#lostRoom();
    });
    // The room is current before connect() returns, so a track subscribed during the join is read.
    this.#rtc = rtc;
    this.#room = room;
    try {
      await room.connect(minted.url, minted.token, { autoSubscribe: true, dynacast: false });
    } catch (err) {
      if (this.#room === room) this.#room = null;
      room.disconnect().catch(() => undefined);
      throw err;
    }
    log.info('livekit worker connected', { churchId, room: roomName(churchId) });
  }

  /** The room went away on its own (LiveKit gave up its own reconnect): rejoin until it works or the transport closes. */
  #lostRoom(): void {
    this.#room = null;
    // The old room's mic tracks are gone; the operator's client publishes again into the new one.
    this.#activeMic = null;
    this.#standby = [];
    for (const entry of this.#published) entry.sid = undefined;
    if (this.#original) {
      this.#original.sid = undefined;
      this.#original.reading = null;
    }
    const rejoin = this.#rejoin(this.#epoch);
    this.#connect = rejoin;
    rejoin.catch(() => {
      if (this.#connect === rejoin) this.#connect = null;
    });
  }

  async #rejoin(epoch: number): Promise<void> {
    const { churchId, log } = this.#deps;
    const backoff = this.#deps.reconnectBackoff ?? DEFAULT_RECONNECT_BACKOFF;
    const sleep = this.#deps.sleep ?? defaultSleep;
    const random = this.#deps.random ?? Math.random;
    for (let attempt = 1; ; attempt++) {
      await sleep(reconnectDelayMs(attempt, backoff, random));
      if (epoch !== this.#epoch) throw new Error('The LiveKit transport was closed.');
      try {
        await this.#doConnect();
        if (epoch !== this.#epoch) throw new Error('The LiveKit transport was closed.');
        await this.#republish();
        log.info('livekit worker rejoined the room', { churchId, attempts: attempt, tracks: this.#published.size });
        this.#event({ kind: 'livekit_rejoined', detail: `attempts=${String(attempt)}` });
        return;
      } catch (err) {
        if (epoch !== this.#epoch) throw err;
        const loud = attempt === RECONNECT_WARN_AFTER || (attempt > RECONNECT_WARN_AFTER && (attempt - RECONNECT_WARN_AFTER) % 10 === 0);
        const fields = { churchId, attempt, error: String(err) };
        if (loud) log.error('livekit worker could not rejoin the room', fields);
        else log.warn('livekit worker could not rejoin the room', fields);
      }
    }
  }

  /** Publishes every open translated track again into the new room, each from a fresh audio source. */
  async #republish(): Promise<void> {
    const { rtc, room } = this.#current();
    for (const entry of [...this.#published]) {
      if (entry.closed) continue;
      const old = entry.source;
      entry.source = new rtc.AudioSource(entry.sampleRate, 1);
      closeSource(old);
      entry.sid = await this.#publish(rtc, room, entry);
      if (!this.#published.has(entry)) this.#unpublish(room, entry);
    }
    const original = this.#original;
    if (original && !original.closed) {
      const old = original.source;
      original.source = new rtc.AudioSource(ORIGINAL_SAMPLE_RATE, 1, ORIGINAL_QUEUE_MS);
      closeSource(old);
      original.sid = await this.#publishOriginal(rtc, room, original.source);
      if (this.#original !== original) this.#unpublishOriginal(room, original);
    }
  }

  #current(): { rtc: LiveKitRtcModule; room: Room } {
    if (!this.#rtc || !this.#room) throw new Error('LiveKit transport is not connected.');
    return { rtc: this.#rtc, room: this.#room };
  }

  async #publish(rtc: LiveKitRtcModule, room: Room, entry: Published): Promise<string | undefined> {
    const track = rtc.LocalAudioTrack.createAudioTrack(trackName(entry.language), entry.source);
    const options = new rtc.TrackPublishOptions({
      source: rtc.TrackSource.SOURCE_MICROPHONE,
      // No discontinuous transmission: a listener must hear the pause, not a cut.
      dtx: false,
      audioEncoding: { maxBitrate: TRACK_BITRATE },
    });
    const publication = await room.localParticipant?.publishTrack(track, options);
    return publication?.sid;
  }

  async #publishOriginal(rtc: LiveKitRtcModule, room: Room, source: AudioSource): Promise<string | undefined> {
    const track = rtc.LocalAudioTrack.createAudioTrack(ORIGINAL_TRACK, source);
    const options = new rtc.TrackPublishOptions({
      source: rtc.TrackSource.SOURCE_MICROPHONE,
      dtx: false,
      audioEncoding: { maxBitrate: ORIGINAL_BITRATE },
    });
    const publication = await room.localParticipant?.publishTrack(track, options);
    return publication?.sid;
  }

  #unpublishOriginal(room: Room | null, original: Original): void {
    const sid = original.sid;
    original.sid = undefined;
    const participant = room?.localParticipant;
    const ended = sid !== undefined && participant ? participant.unpublishTrack(sid) : Promise.resolve();
    ended
      .catch((err: unknown) => {
        this.#deps.log.warn('livekit original track close failed', { churchId: this.#deps.churchId, error: String(err) });
      })
      .finally(() => {
        closeSource(original.source);
      });
  }

  /**
   * Relays one mic track, as it arrives, into the original track: a second
   * reader of the same track at 48 kHz, apart from the engine's 16 kHz one, so
   * the translation path is not touched. Ends when the song ends (the relay is
   * closed) or another mic track takes over.
   */
  async #relayOriginal(rtc: LiveKitRtcModule, track: RemoteTrack, original: Original): Promise<void> {
    if (original.reading === track) return;
    original.reading = track;
    const stream = new rtc.AudioStream(track, { sampleRate: ORIGINAL_SAMPLE_RATE, numChannels: 1 });
    try {
      for await (const frame of stream) {
        if (original.closed || this.#original !== original || this.#activeMic !== track || original.reading !== track) break;
        // While the worker rejoins there is no track to send to: the frame is dropped.
        if (original.sid === undefined) continue;
        original.source.captureFrame(frame).catch((err: unknown) => {
          this.#deps.log.warn('livekit original captureFrame failed', { churchId: this.#deps.churchId, error: String(err) });
        });
      }
    } catch (err) {
      this.#deps.log.warn('livekit original stream ended', { churchId: this.#deps.churchId, error: String(err) });
    } finally {
      if (original.reading === track) original.reading = null;
    }
  }

  async openOriginal(): Promise<OriginalRelay> {
    const { rtc, room } = await this.#ensureConnected();
    const epoch = this.#epoch;
    this.#closeOriginal();
    const original: Original = { source: new rtc.AudioSource(ORIGINAL_SAMPLE_RATE, 1, ORIGINAL_QUEUE_MS), sid: undefined, closed: false, reading: null };
    this.#original = original;
    try {
      original.sid = await this.#publishOriginal(rtc, room, original.source);
    } catch (err) {
      if (this.#original === original) this.#original = null;
      original.closed = true;
      closeSource(original.source);
      throw err;
    }
    if (epoch !== this.#epoch || original.closed) {
      this.#unpublishOriginal(room, original);
      throw new Error('The original sound was closed while it opened.');
    }
    this.#deps.log.info('original sound at songs: relaying', { churchId: this.#deps.churchId });
    const mic = this.#activeMic;
    if (mic) void this.#relayOriginal(rtc, mic, original);
    return {
      close: () => {
        if (this.#original === original) this.#closeOriginal();
      },
    };
  }

  #closeOriginal(): void {
    const original = this.#original;
    if (!original) return;
    this.#original = null;
    original.closed = true;
    original.reading = null;
    this.#unpublishOriginal(this.#room, original);
    this.#deps.log.info('original sound at songs: stopped', { churchId: this.#deps.churchId });
  }

  #unpublish(room: Room | null, entry: Published): void {
    const sid = entry.sid;
    entry.sid = undefined;
    const participant = room?.localParticipant;
    const ended = sid !== undefined && participant ? participant.unpublishTrack(sid) : Promise.resolve();
    ended
      .then(() => {
        closeSource(entry.source);
      })
      .catch((err: unknown) => {
        this.#deps.log.warn('livekit track close failed', { churchId: this.#deps.churchId, language: entry.language, error: String(err) });
      });
  }

  async #readMic(rtc: LiveKitRtcModule, track: RemoteTrack): Promise<void> {
    // One microphone at a time. If a second operator device also publishes, its
    // frames must not be interleaved with the first's: it waits as the standby
    // and takes over the moment the first one ends.
    if (this.#activeMic !== null) {
      if (this.#activeMic !== track && !this.#standby.includes(track)) this.#standby.push(track);
      this.#deps.log.info('a second microphone was published and is kept as standby', { churchId: this.#deps.churchId });
      this.#event({ kind: 'mic_joined', code: 'standby', detail: 'a second microphone, kept as standby' });
      return;
    }
    this.#activeMic = track;
    this.#event({ kind: 'mic_joined', detail: 'operator microphone received' });
    this.#standby = this.#standby.filter((t) => t !== track);
    // The library hands the frames over already in the engine's format (16 kHz mono).
    const stream = new rtc.AudioStream(track, { sampleRate: INPUT_SAMPLE_RATE, numChannels: 1 });
    // A song is on: the original follows this microphone too.
    if (this.#original && !this.#original.closed) void this.#relayOriginal(rtc, track, this.#original);
    try {
      for await (const frame of stream) {
        // A rejoin or close() let go of this track: stop reading it.
        if (this.#activeMic !== track) break;
        const pcm = toEngineMono16k(frame);
        for (const h of this.#micHandlers) h(pcm);
      }
    } catch (err) {
      this.#deps.log.warn('livekit mic stream ended', { churchId: this.#deps.churchId, error: String(err) });
    } finally {
      this.#event({ kind: 'mic_left', detail: 'operator microphone ended' });
      if (this.#activeMic === track) {
        this.#activeMic = null;
        const next = this.#standby.shift();
        if (next) {
          this.#deps.log.warn('the active microphone ended, switching to the standby one', { churchId: this.#deps.churchId });
          void this.#readMic(rtc, next);
        }
      }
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
    const epoch = this.#epoch;
    const entry: Published = { language, sampleRate, source: new rtc.AudioSource(sampleRate, 1), sid: undefined, closed: false };
    try {
      entry.sid = await this.#publish(rtc, room, entry);
    } catch (err) {
      closeSource(entry.source);
      throw err;
    }
    if (epoch !== this.#epoch) {
      this.#unpublish(room, entry);
      throw new Error('The LiveKit transport was closed.');
    }
    this.#published.add(entry);
    return {
      language,
      sampleRate,
      writeFrame: (pcm) => {
        // While the worker rejoins there is no room to send to: the frame is dropped, the pacer keeps time.
        if (entry.sid === undefined) return;
        const frame = new rtc.AudioFrame(pcm, sampleRate, 1, pcm.length);
        entry.source.captureFrame(frame).catch((err: unknown) => {
          log.warn('livekit captureFrame failed', { churchId, language, error: String(err) });
        });
      },
      close: () => {
        if (entry.closed) return;
        entry.closed = true;
        this.#published.delete(entry);
        this.#unpublish(this.#room, entry);
      },
    };
  }

  async close(): Promise<void> {
    this.#epoch++;
    this.#closeOriginal();
    for (const entry of this.#published) {
      entry.closed = true;
      closeSource(entry.source);
    }
    this.#published.clear();
    this.#micHandlers = [];
    this.#activeMic = null;
    this.#standby = [];
    const room = this.#room;
    this.#room = null;
    this.#connect = null;
    try {
      await room?.disconnect();
    } catch (err) {
      this.#deps.log.warn('livekit disconnect failed', { churchId: this.#deps.churchId, error: String(err) });
    }
  }
}

function closeSource(source: AudioSource): void {
  source.close().catch(() => undefined);
}

export function createLiveKitTransport(deps: LiveKitTransportDeps): MediaTransport {
  return new LiveKitTransport(deps);
}
