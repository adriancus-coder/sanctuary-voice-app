/**
 * The listener's audio: a LiveKit room joined with the listener token, subscribed
 * to exactly one language track (never all of them, to save the phone's data),
 * attached to a single <audio> element. Audio only starts after the person taps —
 * browsers block autoplay — so `play()` is called from the tap handler.
 *
 * NOT verified against a live LiveKit project in this environment (no creds); it
 * is written to the documented livekit-client v2 API.
 */
import type { Room, RemoteTrack, RemoteTrackPublication } from 'livekit-client';
import { ORIGINAL_TRACK } from '../../../src/lib/voices.ts';
import { DEFAULT_BALANCE, ORIGINAL_OUT_S, SongMix, mixLevels } from '../../../src/lib/song-mix.ts';

/**
 * The LiveKit client is most of the app's code (about 620 KB), and nothing on
 * screen needs it before sound is wanted: it is loaded on first use, starting
 * as soon as a player exists (a language was chosen), so the first screen
 * opens without waiting for it.
 */
let liveKit: Promise<typeof import('livekit-client')> | null = null;
function loadLiveKit(): Promise<typeof import('livekit-client')> {
  liveKit ??= import('livekit-client').catch((err: unknown) => {
    liveKit = null; // a failed download (network blip) is tried again next time
    throw err;
  });
  return liveKit;
}

export type AudioLink = 'connected' | 'reconnecting' | 'disconnected';

export interface ListenerAudioHandlers {
  onPlayingChange?(playing: boolean): void;
  onError?(message: string): void;
  /** The audio connection's own state (the room reconnects by itself; "disconnected" means it gave up). */
  onLink?(link: AudioLink): void;
}

/** What a voice cue is: a song section's reading (set by the balance) or a quick signal (always at full). */
export type CueKind = 'song' | 'signal';

/**
 * The original sound at songs: the mixer's music and singing, which the server
 * puts in the room as its own track only while a song is on. It is played
 * through the same audio context as the song voice, so the voice can lower it
 * smoothly (see src/lib/song-mix.ts); its <audio> element only keeps the
 * stream flowing (browsers feed a remote stream to Web Audio only while it is
 * attached to an element) and stays silent, as LiveKit does itself.
 */
interface Original {
  readonly track: RemoteTrack;
  readonly element: HTMLMediaElement;
  source: MediaStreamAudioSourceNode | null;
}

/** Something playing a voice cue right now, which can be cut short. */
interface PlayingCue {
  stop(): void;
}

/** How many decoded cues a phone keeps, so a repeated signal starts at once. */
const CUE_CACHE_MAX = 24;

export class ListenerAudio {
  #cue: PlayingCue | null = null;
  /**
   * Plays the voice cues. Phones (iOS above all) refuse sound that does not start
   * from a tap, and a cue arrives from the network, not from a tap. So this
   * context is created and woken inside the person's tap on Play, and every cue
   * after that plays through it.
   */
  #cueContext: AudioContext | null = null;
  readonly #cueBuffers = new Map<string, Promise<AudioBuffer>>();
  readonly #audio: HTMLAudioElement;
  readonly #handlers: ListenerAudioHandlers;
  #room: Room | null = null;
  #trackName: string;
  #wantPlaying = false;
  #track: RemoteTrack | null = null;
  /** The previous reading of the receiver's counters, to turn totals into recent figures. */
  #lastStats: { delay: number; emitted: number; bytes: number } | null = null;
  /** The original sound at songs, while its track is subscribed. */
  #original: Original | null = null;
  /** Whether the original is wanted now: a song is on, the server sends it, and the person has it on. */
  #originalWanted = false;
  #balance = DEFAULT_BALANCE;
  /** The mix at songs, once the audio context exists (the person's tap). */
  #mix: { music: GainNode; voice: GainNode; songs: SongMix } | null = null;
  #originalOff: ReturnType<typeof setTimeout> | null = null;
  /** For the level meter: an analyser on the track being played. */
  #meter: { context: AudioContext; analyser: AnalyserNode; samples: Float32Array<ArrayBuffer>; trackId: string } | null = null;

  constructor(handlers: ListenerAudioHandlers = {}) {
    void loadLiveKit().catch(() => undefined);
    this.#handlers = handlers;
    this.#trackName = '';
    const el = new Audio();
    el.autoplay = false;
    el.addEventListener('playing', () => this.#handlers.onPlayingChange?.(true));
    el.addEventListener('pause', () => this.#handlers.onPlayingChange?.(false));
    el.addEventListener('waiting', () => this.#handlers.onPlayingChange?.(false));
    this.#audio = el;
  }

  /** Joins the room; called again with a fresh grant to rejoin, keeping the same player (and the person's tap). */
  async connect(url: string, token: string, trackName: string): Promise<void> {
    let lk: typeof import('livekit-client');
    try {
      lk = await loadLiveKit();
    } catch (err) {
      this.#handlers.onError?.(String(err));
      this.#handlers.onLink?.('disconnected');
      return;
    }
    const { Room, RoomEvent, Track } = lk;
    this.#trackName = trackName;
    this.#dropRoom();
    const room = new Room({ adaptiveStream: true, dynacast: true });
    this.#room = room;
    room.on(RoomEvent.TrackPublished, (pub: RemoteTrackPublication) => {
      this.#maybeSubscribe(pub);
    });
    room.on(RoomEvent.TrackSubscribed, (track: RemoteTrack, pub: RemoteTrackPublication) => {
      if (pub.trackName === ORIGINAL_TRACK && track.kind === Track.Kind.Audio) {
        this.#attachOriginal(track);
        return;
      }
      if (pub.trackName === this.#trackName && track.kind === Track.Kind.Audio) {
        track.attach(this.#audio);
        this.#track = track;
        this.#lastStats = null;
        if (this.#wantPlaying) void this.#audio.play().catch(() => undefined);
      }
    });
    room.on(RoomEvent.TrackUnsubscribed, (track: RemoteTrack) => {
      if (this.#original?.track === track) this.#detachOriginal();
    });
    room.on(RoomEvent.Reconnecting, () => this.#handlers.onLink?.('reconnecting'));
    room.on(RoomEvent.Reconnected, () => this.#handlers.onLink?.('connected'));
    room.on(RoomEvent.Disconnected, () => this.#handlers.onLink?.('disconnected'));
    try {
      await room.connect(url, token, { autoSubscribe: false });
      this.#handlers.onLink?.('connected');
      for (const participant of room.remoteParticipants.values()) {
        for (const pub of participant.trackPublications.values()) this.#maybeSubscribe(pub);
      }
    } catch (err) {
      this.#handlers.onError?.(String(err));
      this.#handlers.onLink?.('disconnected');
    }
  }

  /**
   * How loud the track is right now, 0..1 (−60 dB and below is 0, full scale is
   * 1). For a level meter; 0 while nothing is attached.
   */
  level(): number {
    const media = this.#track?.mediaStreamTrack;
    if (!media) return 0;
    try {
      if (this.#meter?.trackId !== media.id) {
        void this.#meter?.context.close().catch(() => undefined);
        const context = new AudioContext();
        const analyser = context.createAnalyser();
        analyser.fftSize = 1024;
        context.createMediaStreamSource(new MediaStream([media])).connect(analyser);
        this.#meter = { context, analyser, samples: new Float32Array(analyser.fftSize), trackId: media.id };
      }
      const { context, analyser, samples } = this.#meter;
      if (context.state === 'suspended') void context.resume().catch(() => undefined);
      analyser.getFloatTimeDomainData(samples);
      let sum = 0;
      for (const s of samples) sum += s * s;
      const rms = Math.sqrt(sum / samples.length);
      if (rms <= 0) return 0;
      return Math.max(0, Math.min(1, 1 + (20 * Math.log10(rms)) / 60));
    } catch {
      return 0;
    }
  }

  #maybeSubscribe(pub: RemoteTrackPublication): void {
    if (pub.trackName === this.#trackName) pub.setSubscribed(true);
    // The original is in the room only during a song; taken only when wanted, to save the phone's data.
    if (pub.trackName === ORIGINAL_TRACK && this.#originalWanted) pub.setSubscribed(true);
  }

  #originalPublications(): RemoteTrackPublication[] {
    const room = this.#room;
    if (!room) return [];
    const found: RemoteTrackPublication[] = [];
    for (const participant of room.remoteParticipants.values()) {
      for (const pub of participant.trackPublications.values()) if (pub.trackName === ORIGINAL_TRACK) found.push(pub);
    }
    return found;
  }

  /**
   * A song is on and the original is sent (true), or the song ended or the
   * person turned it off (false). On: the track is taken and comes in over a
   * moment. Off: it fades out (a quarter of a second) and is let go.
   */
  setOriginal(on: boolean): void {
    if (on === this.#originalWanted) return;
    this.#originalWanted = on;
    if (this.#originalOff !== null) {
      clearTimeout(this.#originalOff);
      this.#originalOff = null;
    }
    if (on) {
      for (const pub of this.#originalPublications()) pub.setSubscribed(true);
      this.#mix?.songs.setOriginal(this.#wantPlaying);
      return;
    }
    this.#mix?.songs.setOriginal(false);
    if (this.#original && !this.#mix) this.#original.element.volume = 0;
    this.#originalOff = setTimeout(
      () => {
        this.#originalOff = null;
        if (this.#originalWanted) return;
        for (const pub of this.#originalPublications()) pub.setSubscribed(false);
        this.#detachOriginal();
      },
      Math.round(ORIGINAL_OUT_S * 1000) + 50,
    );
  }

  /** Whether the original is being heard now (its track is here and wanted). */
  get originalPlaying(): boolean {
    return this.#original !== null && this.#originalWanted && this.#wantPlaying;
  }

  /** The balance between music and voice at songs (0 most music, 100 most voice). */
  setBalance(balance: number): void {
    this.#balance = balance;
    this.#mix?.songs.setBalance(balance);
    if (this.#original && !this.#mix) this.#original.element.volume = mixLevels(balance).music;
  }

  #attachOriginal(track: RemoteTrack): void {
    this.#detachOriginal();
    const element = track.attach();
    const original: Original = { track, element, source: null };
    this.#original = original;
    this.#routeOriginal();
    if (this.#wantPlaying) void element.play().catch(() => undefined);
  }

  /** Sends the original through the mix, once the person's tap made the audio context. */
  #routeOriginal(): void {
    const original = this.#original;
    const mix = this.#mix;
    const context = this.#cueContext;
    if (!original || original.source) return;
    const media = original.track.mediaStreamTrack;
    if (!mix || !context || context.state === 'closed') {
      // No Web Audio (an old browser): the element plays it, at the balance's level; no smooth lowering.
      original.element.muted = false;
      original.element.volume = this.#originalWanted ? mixLevels(this.#balance).music : 0;
      return;
    }
    try {
      original.element.muted = true;
      original.element.volume = 0;
      original.source = context.createMediaStreamSource(new MediaStream([media]));
      original.source.connect(mix.music);
      mix.songs.setOriginal(this.#originalWanted && this.#wantPlaying);
    } catch {
      original.source = null;
      original.element.muted = false;
    }
  }

  #detachOriginal(): void {
    const original = this.#original;
    if (!original) return;
    this.#original = null;
    original.source?.disconnect();
    original.track.detach(original.element);
    original.element.pause();
  }

  /** Subscribe to a different language's track; call after the server grant for the new language. */
  switchTrack(trackName: string): void {
    const previous = this.#trackName;
    this.#trackName = trackName;
    const room = this.#room;
    if (!room) return;
    for (const participant of room.remoteParticipants.values()) {
      for (const pub of participant.trackPublications.values()) {
        if (pub.trackName === previous && previous !== trackName) pub.setSubscribed(false);
        if (pub.trackName === trackName) pub.setSubscribed(true);
      }
    }
  }

  async play(): Promise<void> {
    this.#wantPlaying = true;
    this.#unlockCues();
    if (this.#original) {
      void this.#original.element.play().catch(() => undefined);
      this.#mix?.songs.setOriginal(this.#originalWanted);
    }
    try {
      await this.#audio.play();
    } catch (err) {
      this.#handlers.onError?.(String(err));
    }
  }

  pause(): void {
    this.#wantPlaying = false;
    this.#audio.pause();
    // Every sound stops with the person's pause (or the headphones' rule), the original too.
    this.#mix?.songs.setOriginal(false);
    this.#original?.element.pause();
  }

  /**
   * How the audio is doing right now, from the browser's own receiver counters:
   * the playout (jitter) buffer the phone is holding, in ms, and whether audio
   * data has arrived since the last look. Null where the browser does not say.
   */
  async playout(): Promise<{ bufferMs: number | null; audioOk: boolean | null }> {
    const unknown = { bufferMs: null, audioOk: null };
    try {
      const report = await this.#track?.getRTCStatsReport();
      if (!report) return unknown;
      let found: { delay: number; emitted: number; bytes: number } | null = null;
      report.forEach((entry: Record<string, unknown>) => {
        if (entry['type'] !== 'inbound-rtp' || entry['kind'] !== 'audio') return;
        const delay = entry['jitterBufferDelay'];
        const emitted = entry['jitterBufferEmittedCount'];
        const bytes = entry['bytesReceived'];
        found = { delay: typeof delay === 'number' ? delay : 0, emitted: typeof emitted === 'number' ? emitted : 0, bytes: typeof bytes === 'number' ? bytes : 0 };
      });
      const now = found as { delay: number; emitted: number; bytes: number } | null;
      if (now === null) return unknown;
      const before = this.#lastStats;
      this.#lastStats = now;
      if (before === null) return unknown;
      const emitted = now.emitted - before.emitted;
      return {
        bufferMs: emitted > 0 ? ((now.delay - before.delay) / emitted) * 1000 : null,
        audioOk: now.bytes > before.bytes,
      };
    } catch {
      return unknown;
    }
  }

  get wantsPlaying(): boolean {
    return this.#wantPlaying;
  }

  /**
   * Lowers the translation for a moment (while a voice cue speaks) and restores
   * it. Best-effort: iOS Safari ignores an audio element's volume, so there the
   * cue simply plays over the translation.
   */
  setDucked(ducked: boolean): void {
    this.#audio.volume = ducked ? 0.2 : 1;
    // The original at songs goes down to about a quarter, smoothly, and comes back after.
    this.#mix?.songs.setReading(ducked);
    const original = this.#original;
    if (original && !this.#mix && this.#originalWanted) {
      const levels = mixLevels(this.#balance);
      original.element.volume = ducked ? levels.musicDucked : levels.music;
    }
  }

  /**
   * Must run inside the person's tap: makes (or wakes) the context cues play
   * through, and plays a moment of silence in it, which is what iOS takes as
   * permission for later sound.
   */
  #unlockCues(): void {
    try {
      if (typeof AudioContext !== 'function') return;
      this.#cueContext ??= new AudioContext();
      const context = this.#cueContext;
      void context.resume().catch(() => undefined);
      if (!this.#mix) {
        const music = context.createGain();
        const voice = context.createGain();
        music.connect(context.destination);
        voice.connect(context.destination);
        this.#mix = { music, voice, songs: new SongMix(music.gain, voice.gain, () => context.currentTime, this.#balance) };
        this.#routeOriginal();
      }
      const silence = context.createBufferSource();
      silence.buffer = context.createBuffer(1, 1, context.sampleRate);
      silence.connect(context.destination);
      silence.start(0);
    } catch {
      this.#cueContext = null;
    }
  }

  #decoded(url: string, context: AudioContext): Promise<AudioBuffer> {
    let buffer = this.#cueBuffers.get(url);
    if (buffer === undefined) {
      buffer = fetch(url)
        .then((res) => {
          if (!res.ok) throw new Error(`cue ${String(res.status)}`);
          return res.arrayBuffer();
        })
        .then((bytes) => context.decodeAudioData(bytes));
      // A failed fetch is not kept, so the next tap tries again.
      buffer.catch(() => this.#cueBuffers.delete(url));
      this.#cueBuffers.set(url, buffer);
      while (this.#cueBuffers.size > CUE_CACHE_MAX) {
        const oldest = this.#cueBuffers.keys().next().value;
        if (oldest === undefined) break;
        this.#cueBuffers.delete(oldest);
      }
    }
    return buffer;
  }

  /**
   * Plays a short prepared voice cue over the translation, lowered meanwhile.
   * Only when the person has sound on: a cue never starts audio they paused.
   * Resolves true when the cue played to its end.
   */
  playCue(url: string, maxMs = 8000, kind: CueKind = 'signal'): Promise<boolean> {
    if (!this.#wantPlaying) return Promise.resolve(false);
    this.stopCue();
    return new Promise((resolve) => {
      let settled = false;
      let stopSound = (): void => undefined;
      const playing: PlayingCue = {
        stop: () => {
          finish(false);
        },
      };
      this.#cue = playing;
      const finish = (played: boolean): void => {
        if (settled) return;
        settled = true;
        clearTimeout(limit);
        // A newer cue may already have taken over; only the current one restores the volume.
        if (this.#cue === playing) {
          this.#cue = null;
          this.setDucked(false);
        }
        stopSound();
        resolve(played);
      };
      // Never leave the translation lowered for longer than the cue can last
      // (the time to fetch it included).
      const limit = setTimeout(() => {
        finish(false);
      }, maxMs);
      this.setDucked(true);

      const context = this.#cueContext;
      if (context !== null && context.state !== 'closed') {
        if (context.state !== 'running') void context.resume().catch(() => undefined);
        this.#decoded(url, context)
          .then((buffer) => {
            if (settled) return;
            const source = context.createBufferSource();
            source.buffer = buffer;
            // A song's reading goes through the balance; a quick signal is always said at full.
            source.connect(kind === 'song' && this.#mix ? this.#mix.voice : context.destination);
            source.onended = () => {
              finish(true);
            };
            stopSound = () => {
              try {
                source.stop();
              } catch {
                // already stopped
              }
            };
            source.start();
          })
          .catch(() => {
            if (!settled) this.#playCueElement(url, kind, finish, (stop) => (stopSound = stop));
          });
        return;
      }
      this.#playCueElement(url, kind, finish, (stop) => (stopSound = stop));
    });
  }

  /** The fallback: an <audio> element of its own (works where the browser lets a page play after a first tap). */
  #playCueElement(url: string, kind: CueKind, finish: (played: boolean) => void, onStop: (stop: () => void) => void): void {
    const cue = new Audio(url);
    if (kind === 'song') cue.volume = mixLevels(this.#balance).voice;
    onStop(() => {
      cue.pause();
    });
    cue.addEventListener('ended', () => {
      finish(true);
    });
    cue.addEventListener('error', () => {
      finish(false);
    });
    cue.play().catch(() => {
      finish(false);
    });
  }

  /** Cuts a cue short (a new song section, the song ended, the person paused). */
  stopCue(): void {
    const cue = this.#cue;
    if (!cue) return;
    cue.stop();
    this.#cue = null;
    this.setDucked(false);
  }

  /**
   * Leaves the current room without telling the handlers: a room that is being
   * replaced (a fresh grant after LiveKit gave up) or closed is not news.
   */
  #dropRoom(): void {
    const room = this.#room;
    if (!room) return;
    room.removeAllListeners();
    void room.disconnect();
    this.#room = null;
    this.#track = null;
    // The new room's original (if a song is on) is taken again when it is published there.
    this.#detachOriginal();
    this.#lastStats = null;
  }

  close(): void {
    this.stopCue();
    if (this.#originalOff !== null) clearTimeout(this.#originalOff);
    this.#originalOff = null;
    this.#detachOriginal();
    this.#mix = null;
    void this.#cueContext?.close().catch(() => undefined);
    this.#cueContext = null;
    this.#cueBuffers.clear();
    this.#audio.pause();
    this.#dropRoom();
    void this.#meter?.context.close().catch(() => undefined);
    this.#meter = null;
  }
}

/**
 * Plays a one-second test tone and reports whether the browser actually ran it.
 * "Played" means the phone's audio output accepted it — it cannot tell whether
 * the volume is up or headphones are in.
 */
export async function playTestTone(): Promise<boolean> {
  try {
    const context = new AudioContext();
    await context.resume();
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.frequency.value = 660;
    gain.gain.setValueAtTime(0.0001, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.25, context.currentTime + 0.05);
    gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 1);
    oscillator.connect(gain).connect(context.destination);
    oscillator.start();
    oscillator.stop(context.currentTime + 1);
    await new Promise((resolve) => setTimeout(resolve, 1100));
    const played = context.state === 'running';
    void context.close();
    return played;
  } catch {
    return false;
  }
}

/** A no-op stand-in for environments without the audio APIs (SSR, tests, no LiveKit). */
export function audioSupported(): boolean {
  return typeof window !== 'undefined' && typeof window.WebSocket !== 'undefined';
}

/** Keeps the screen awake (dimmed) so audio does not stop; released on close. Best-effort. */
export async function requestWakeLock(): Promise<() => void> {
  try {
    // Missing support throws (older browsers) and is caught below.
    const sentinel = await navigator.wakeLock.request('screen');
    return () => {
      void sentinel.release().catch(() => undefined);
    };
  } catch {
    return () => undefined;
  }
}
