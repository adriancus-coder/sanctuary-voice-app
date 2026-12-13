/**
 * The operator's monitor: one translated stream played in this browser only.
 *
 *   LiveKit track → gain (volume, boost up to 4×) → limiter → meter → mute → speakers
 *
 * It joins the church's audio room with its own hidden, subscribe-only token
 * (GET /api/live/monitor-token), so it changes nothing for listeners: it is not
 * a consumer, not a listener, and it can never publish. It shares nothing with
 * the operator's microphone (mic.ts publishes the raw capture, outside any Web
 * Audio graph), so the monitored sound is never mixed into what is translated;
 * the only way back into the mic is through the air, hence the headphones ask.
 *
 * Re-attaching is automatic: a track the worker publishes again after a rejoin,
 * or a language that restarts, is followed by name (TrackFollower). If LiveKit
 * gives up, the room is joined again with a fresh token.
 *
 * NOT verified against a live LiveKit project here (no credentials); written to
 * the livekit-client v2 API, like the listener's audio.ts.
 */
// Types only: the LiveKit client (about 620 KB) is loaded when the monitor first joins, not with the page.
import type { Room, RemoteTrack, RemoteTrackPublication } from 'livekit-client';

/** The LiveKit client once loaded (it is a shared chunk with the microphone's). */
let liveKit: typeof import('livekit-client') | null = null;
import { api } from './api.ts';
import { Backoff } from './backoff.ts';
import { LIMITER, gainOf, meterLevel, TrackFollower } from './monitor-logic.ts';

export type MonitorLink = 'connecting' | 'connected' | 'reconnecting';

export interface MonitorHandlers {
  onLink?(link: MonitorLink): void;
  /** Whether the chosen stream's track is attached and feeding the chain. */
  onTrack?(attached: boolean): void;
}

interface Chain {
  readonly context: AudioContext;
  readonly gain: GainNode;
  readonly limiter: DynamicsCompressorNode;
  readonly analyser: AnalyserNode;
  readonly mute: GainNode;
  readonly samples: Float32Array<ArrayBuffer>;
}

/** Smoothing for volume and mute changes, so they never click. */
const RAMP_S = 0.03;

export class OperatorMonitor {
  readonly #handlers: MonitorHandlers;
  readonly #follower = new TrackFollower();
  readonly #backoff = new Backoff({ baseMs: 1000, maxMs: 15_000 });
  /**
   * Chrome only delivers a remote WebRTC track to Web Audio while a media
   * element plays it too, so it plays here, muted: the sound heard is the chain's.
   */
  readonly #element: HTMLAudioElement;
  #chain: Chain | null = null;
  #source: MediaStreamAudioSourceNode | null = null;
  #room: Room | null = null;
  #volume = 100;
  #muted = false;
  #closed = false;
  #joining = false;

  constructor(handlers: MonitorHandlers = {}) {
    this.#handlers = handlers;
    const el = new Audio();
    el.muted = true;
    el.autoplay = true;
    this.#element = el;
  }

  /**
   * Must run inside the operator's tap: makes (or wakes) the audio context and
   * plays a moment of silence in it, which is what iOS Safari takes as leave to
   * play sound later.
   */
  unlock(): void {
    const chain = this.#ensureChain();
    if (!chain) return;
    void chain.context.resume().catch(() => undefined);
    try {
      const silence = chain.context.createBufferSource();
      silence.buffer = chain.context.createBuffer(1, 1, chain.context.sampleRate);
      silence.connect(chain.context.destination);
      silence.start(0);
    } catch {
      // nothing to unlock with; resume() above is the rest of it
    }
  }

  /** The context was stopped by the system (a call, the page hidden on iOS) and needs another tap. */
  get needsTap(): boolean {
    const state = this.#chain?.context.state;
    return state !== undefined && state !== 'running';
  }

  /** Joins the audio room (once; later joins happen by themselves). */
  async start(): Promise<void> {
    if (this.#room || this.#joining || this.#closed) return;
    await this.#join();
  }

  /** Chooses the stream to hear by its track name, or none. */
  choose(trackName: string | null): void {
    if (trackName === this.#follower.wanted) return;
    this.#follower.want(trackName);
    this.#detach();
    const room = this.#room;
    if (!room) return;
    for (const participant of room.remoteParticipants.values()) {
      for (const pub of participant.trackPublications.values()) {
        const wanted = pub.trackName === trackName;
        if (pub.isSubscribed !== wanted) pub.setSubscribed(wanted);
        if (wanted && pub.track) this.#offer(pub.track, pub);
      }
    }
  }

  setVolume(percent: number): void {
    this.#volume = percent;
    const chain = this.#chain;
    if (chain) chain.gain.gain.setTargetAtTime(gainOf(percent), chain.context.currentTime, RAMP_S);
  }

  setMuted(muted: boolean): void {
    this.#muted = muted;
    const chain = this.#chain;
    if (chain) chain.mute.gain.setTargetAtTime(muted ? 0 : 1, chain.context.currentTime, RAMP_S);
  }

  /**
   * The level after the limiter (0..1, what would be heard unmuted) and how many
   * dB the limiter is taking off the peaks right now.
   */
  reading(): { level: number; limitingDb: number } {
    const chain = this.#chain;
    if (!chain || !this.#source) return { level: 0, limitingDb: 0 };
    chain.analyser.getFloatTimeDomainData(chain.samples);
    // `reduction` is negative dB (0 when nothing is held back).
    return { level: meterLevel(chain.samples), limitingDb: Math.max(0, -chain.limiter.reduction) };
  }

  close(): void {
    this.#closed = true;
    this.#backoff.reset();
    this.#dropRoom();
    this.#detach();
    this.#element.srcObject = null;
    void this.#chain?.context.close().catch(() => undefined);
    this.#chain = null;
  }

  #ensureChain(): Chain | null {
    if (this.#chain && this.#chain.context.state !== 'closed') return this.#chain;
    if (typeof AudioContext !== 'function') return null;
    try {
      const context = new AudioContext({ latencyHint: 'interactive' });
      const gain = context.createGain();
      gain.gain.value = gainOf(this.#volume);
      const limiter = context.createDynamicsCompressor();
      limiter.threshold.value = LIMITER.thresholdDb;
      limiter.knee.value = LIMITER.kneeDb;
      limiter.ratio.value = LIMITER.ratio;
      limiter.attack.value = LIMITER.attackS;
      limiter.release.value = LIMITER.releaseS;
      const analyser = context.createAnalyser();
      analyser.fftSize = 1024;
      const mute = context.createGain();
      mute.gain.value = this.#muted ? 0 : 1;
      gain.connect(limiter);
      limiter.connect(analyser);
      analyser.connect(mute);
      mute.connect(context.destination);
      this.#chain = { context, gain, limiter, analyser, mute, samples: new Float32Array(analyser.fftSize) };
      return this.#chain;
    } catch {
      return null;
    }
  }

  async #join(): Promise<void> {
    this.#joining = true;
    this.#handlers.onLink?.(this.#backoff.attempts > 0 ? 'reconnecting' : 'connecting');
    try {
      liveKit ??= await import('livekit-client');
    } catch {
      // The download failed (link down): the same as a failed join, tried again later.
      this.#joining = false;
      if (!this.#closed) this.#lostRoom();
      return;
    }
    const { Room, RoomEvent } = liveKit;
    const room = new Room({ adaptiveStream: false, dynacast: false });
    try {
      const grant = await api.monitorToken();
      if (this.#closed) return;
      room.on(RoomEvent.TrackPublished, (pub: RemoteTrackPublication) => {
        if (this.#follower.shouldSubscribe(pub.trackName)) pub.setSubscribed(true);
      });
      room.on(RoomEvent.TrackSubscribed, (track: RemoteTrack, pub: RemoteTrackPublication) => {
        this.#offer(track, pub);
      });
      room.on(RoomEvent.TrackUnsubscribed, (track: RemoteTrack) => {
        if (this.#follower.lost(track.mediaStreamTrack.id)) this.#detach();
      });
      room.on(RoomEvent.Reconnecting, () => this.#handlers.onLink?.('reconnecting'));
      room.on(RoomEvent.Reconnected, () => this.#handlers.onLink?.('connected'));
      room.on(RoomEvent.Disconnected, () => {
        if (room !== this.#room) return;
        this.#lostRoom();
      });
      this.#room = room;
      await room.connect(grant.livekit.url, grant.livekit.token, { autoSubscribe: false });
      if (this.#stale(room)) return;
      this.#backoff.reset();
      this.#handlers.onLink?.('connected');
      for (const participant of room.remoteParticipants.values()) {
        for (const pub of participant.trackPublications.values()) {
          if (this.#follower.shouldSubscribe(pub.trackName)) pub.setSubscribed(true);
        }
      }
    } catch {
      // No token (link down, server restarting) or the join failed: try again later.
      room.removeAllListeners();
      void room.disconnect().catch(() => undefined);
      if (!this.#closed) this.#lostRoom();
    } finally {
      this.#joining = false;
    }
  }

  /** Closed, or a newer room took over, while this one was joining. */
  #stale(room: Room): boolean {
    return this.#closed || room !== this.#room;
  }

  /** LiveKit gave up (or the join failed): join again with a fresh token, waiting longer each time. */
  #lostRoom(): void {
    this.#dropRoom();
    this.#detach();
    this.#follower.reset();
    if (this.#closed) return;
    this.#handlers.onLink?.('reconnecting');
    this.#backoff.schedule(() => {
      if (!this.#closed) void this.#join();
    });
  }

  #dropRoom(): void {
    const room = this.#room;
    this.#room = null;
    if (!room) return;
    room.removeAllListeners();
    void room.disconnect().catch(() => undefined);
  }

  #offer(track: RemoteTrack, pub: RemoteTrackPublication): void {
    if (track.kind !== liveKit?.Track.Kind.Audio) return;
    const media = track.mediaStreamTrack;
    if (this.#follower.offer(pub.trackName, media.id) !== 'attach') return;
    this.#attach(media);
  }

  #attach(media: MediaStreamTrack): void {
    this.#detach(false);
    const chain = this.#ensureChain();
    if (!chain) return;
    const stream = new MediaStream([media]);
    this.#element.srcObject = stream;
    void this.#element.play().catch(() => undefined);
    try {
      const source = chain.context.createMediaStreamSource(stream);
      source.connect(chain.gain);
      this.#source = source;
      if (chain.context.state !== 'running') void chain.context.resume().catch(() => undefined);
      this.#handlers.onTrack?.(true);
    } catch {
      this.#handlers.onTrack?.(false);
    }
  }

  #detach(report = true): void {
    const source = this.#source;
    this.#source = null;
    if (source) {
      try {
        source.disconnect();
      } catch {
        // already disconnected
      }
    }
    this.#element.srcObject = null;
    if (report) this.#handlers.onTrack?.(false);
  }
}
