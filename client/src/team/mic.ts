/**
 * The operator's microphone: choosing the device, showing its level, and
 * sending it to the church's room for translation.
 *
 * The meter measures what is sent, so what it shows is what the translator
 * hears. By default nothing is processed (the input is normally a feed from the
 * mixing desk, and processing meant for calls would pump and clip it) and the
 * raw track is sent. The operator can turn on sound processing (mic-processing.ts):
 * the browser's own (noise suppression, voice isolation, echo cancellation,
 * automatic gain; captured again when changed) and our Web Audio chain
 * (gain → high-pass → noise gate → compressor → limiter; changed live). While
 * the chain is on, its output track is sent instead of the raw one; if the audio
 * context is not running yet (no tap on the page), the raw track is sent until
 * it is, then swapped in place.
 *
 * It recovers by itself: when the room is lost or the first connection fails it
 * tries again with backoff (1 s … 30 s) for as long as the operator wants to send;
 * when the input device ends (unplugged, taken by another app) it captures again,
 * falling back to the default input, and publishes the new track; and when a
 * device is plugged in (`devicechange`) it picks the remembered one back up.
 *
 * It belongs to the team app's live session (live-session.ts), not to one
 * screen, so moving between the team tabs never stops it. LiveKit's own
 * "disconnect on page leave" is off: it disconnects on `beforeunload`, which
 * also fires when the operator answers "Stay" to the browser's leave question.
 * The room is left here on `pagehide` instead, when the page really goes, and
 * joined again if the browser brings the page back from its back/forward cache.
 * When the page becomes visible again, a suspended audio context is woken.
 *
 * Sending is NOT verified against a live LiveKit project in this environment
 * (no credentials); it is written to the documented livekit-client v2 API.
 */
import { signal } from '@preact/signals';
// Types only: the LiveKit client (about 620 KB) is loaded when the microphone is first sent, not with the page.
import type { Room, LocalTrackPublication } from 'livekit-client';
import { WORKER_IDENTITY } from '../../../src/lib/voices.ts';
import { api, ApiError } from './api.ts';
import { Backoff } from './backoff.ts';
import { GATE_PROCESSOR, gateWorkletSource } from './gate-worklet.ts';
import {
  captureConstraints,
  chainActive,
  gainOfDb,
  limiterOn,
  meterOfRms,
  needsRecapture,
  parseProcessing,
  type MicProcessing,
} from './mic-processing.ts';
import { senderFigures, type Quality, type SenderReading } from './live-status.ts';

/** LIVE-STATUS: the microphone's connection to LiveKit, for the status card. */
export interface MicLink {
  readonly quality: Quality;
  readonly rttMs: number | null;
  readonly lossPct: number | null;
  readonly upKbps: number | null;
}
const NO_LINK: MicLink = { quality: 'unknown', rttMs: null, lossPct: null, upKbps: null };
/** How often the sender's WebRTC statistics are read while sending. */
const STATS_MS = 2000;
/** LIVE-STATUS: what the page reports to the server's event log (POST /api/live/events). */
export type MicLinkEvent = { readonly kind: 'op_reconnecting' } | { readonly kind: 'op_reconnected'; readonly ms: number } | { readonly kind: 'op_lost' } | { readonly kind: 'op_quality'; readonly code: Quality };

export type MicPermission = 'unknown' | 'granted' | 'blocked' | 'none';
export type MicSending = 'idle' | 'connecting' | 'sending' | 'failed';

const DEVICE_KEY = 'sv.team.mic';
const ENABLED_KEY = 'sv.team.micOn';
const PROCESSING_KEY = 'sv.team.micProcessing';
/** RMS above this (about −46 dBFS) counts as "there is signal". */
const SIGNAL_RMS = 0.005;

export class OperatorMic {
  readonly devices = signal<readonly MediaDeviceInfo[]>([]);
  readonly deviceId = signal<string | null>(localStorage.getItem(DEVICE_KEY));
  readonly permission = signal<MicPermission>('unknown');
  /** 0..1 on a decibel scale, for the meter. */
  readonly level = signal(0);
  readonly hasSignal = signal(false);
  readonly sending = signal<MicSending>('idle');
  readonly failure = signal<string | null>(null);
  /** A failed send will be tried again by itself (the screen says so). */
  readonly retrying = signal(false);
  /** Sound processing chosen on this computer. */
  readonly processing = signal<MicProcessing>(OperatorMic.#savedProcessing());
  /** The raw input before our chain, 0..1 (same scale as `level`). */
  readonly inputLevel = signal(0);
  /** How much the limiter is holding back right now, in dB (0 = nothing). */
  readonly limitingDb = signal(0);
  /** The noise gate is closed (only meaningful while it is on). */
  readonly gateClosed = signal(false);
  /** The noise gate could not be loaded in this browser. */
  readonly gateUnavailable = signal(false);
  /** Processing is chosen but waits for a tap on the page to start (raw sound is sent meanwhile). */
  readonly processingWaiting = signal(false);
  /** The browser knows strong voice isolation. */
  readonly voiceIsolationSupported: boolean = OperatorMic.#voiceIsolation();
  /** LIVE-STATUS: LiveKit's connection quality and the sender's WebRTC figures. */
  readonly link = signal<MicLink>(NO_LINK);
  /** LIVE-STATUS: times the room reconnected since this page opened. */
  readonly reconnects = signal(0);
  /** LIVE-STATUS: the system muted the input (another app took it, a hardware mute). */
  readonly trackMuted = signal(false);
  /** LIVE-STATUS: told about reconnects and a poor connection (the session sends them to the server). */
  onLinkEvent: ((event: MicLinkEvent) => void) | null = null;
  #statsTimer: ReturnType<typeof setInterval> | null = null;
  #lastReading: SenderReading | null = null;

  #stream: MediaStream | null = null;
  #context: AudioContext | null = null;
  #nodes: ChainNodes | null = null;
  #meterTimer: ReturnType<typeof setInterval> | null = null;
  #lastSignalAt = 0;
  #room: Room | null = null;
  #publication: LocalTrackPublication | null = null;
  /** The operator asked to send (publish) and has not stopped (unpublish). */
  #wantSending = false;
  readonly #sendRetry = new Backoff();
  readonly #deviceRetry = new Backoff();
  #recovering: Promise<void> | null = null;
  /** The input ended and could not be captured again yet. */
  #deviceLost = false;
  readonly #onDeviceChange = (): void => {
    void this.#deviceChanged();
  };

  readonly #onTap = (): void => {
    this.unlock();
  };

  readonly #onVisible = (): void => {
    if (document.visibilityState === 'visible') this.unlock();
  };

  /** The page is going (closed, reloaded, another site): leave the room now rather than when it times out. */
  readonly #onPageHide = (): void => {
    const room = this.#room;
    if (!room) return;
    this.#room = null;
    this.#publication = null;
    this.#stopStats();
    void room.disconnect();
    this.sending.value = 'failed';
  };

  /** Back from the back/forward cache: join again if the operator was sending. */
  readonly #onPageShow = (event: PageTransitionEvent): void => {
    if (event.persisted && this.#wantSending && !this.#room) void this.#connect();
  };

  constructor() {
    navigator.mediaDevices.addEventListener('devicechange', this.#onDeviceChange);
    // Any tap on the page may wake the audio context (browsers need a gesture for that).
    document.addEventListener('pointerdown', this.#onTap, true);
    document.addEventListener('visibilitychange', this.#onVisible);
    window.addEventListener('pagehide', this.#onPageHide);
    window.addEventListener('pageshow', this.#onPageShow);
  }

  static #savedProcessing(): MicProcessing {
    try {
      return parseProcessing(localStorage.getItem(PROCESSING_KEY));
    } catch {
      return parseProcessing(null);
    }
  }

  static #voiceIsolation(): boolean {
    try {
      return (navigator.mediaDevices.getSupportedConstraints() as Record<string, boolean | undefined>)['voiceIsolation'] === true;
    } catch {
      return false;
    }
  }

  /** Wakes the audio context if a browser left it suspended. Safe to call any time. */
  unlock(): void {
    const context = this.#context;
    if (context?.state === 'suspended') void context.resume().catch(() => undefined);
  }

  /** Applies a new processing choice: live for our chain, capturing again for the browser's own. */
  async setProcessing(next: MicProcessing): Promise<void> {
    const before = this.processing.value;
    this.processing.value = next;
    try {
      localStorage.setItem(PROCESSING_KEY, JSON.stringify(next));
    } catch {
      /* private mode: the choice lasts until the page is closed */
    }
    this.unlock();
    if (!this.#stream) return;
    if (needsRecapture(before, next)) {
      // Same path as choosing another microphone: a short gap, then the new capture is sent.
      const id = this.deviceId.value;
      if (id !== null) await this.select(id);
      else await this.#reselectDefault();
      return;
    }
    this.#applyChain();
    await this.#syncSentTrack();
  }

  async #reselectDefault(): Promise<void> {
    const wasSending = this.sending.value === 'sending';
    if (wasSending) await this.#unpublishTrack();
    await this.enable();
    if (wasSending) await this.#publishTrack();
  }

  /** Whether the operator turned the microphone on here before (so a reload can resume it). */
  static wasEnabled(): boolean {
    return localStorage.getItem(ENABLED_KEY) === '1';
  }

  /** Asks for the microphone (the browser prompts the first time) and starts the meter. */
  async enable(): Promise<boolean> {
    try {
      await this.#capture(this.deviceId.value);
      this.permission.value = 'granted';
      localStorage.setItem(ENABLED_KEY, '1');
      await this.#listDevices();
      return true;
    } catch (err) {
      const name = err instanceof DOMException ? err.name : '';
      this.permission.value = name === 'NotFoundError' || name === 'OverconstrainedError' ? 'none' : 'blocked';
      // A remembered device that is no longer plugged in: fall back to the default one once.
      if (name === 'OverconstrainedError' && this.deviceId.value !== null) {
        this.deviceId.value = null;
        localStorage.removeItem(DEVICE_KEY);
        return this.enable();
      }
      return false;
    }
  }

  async select(deviceId: string): Promise<void> {
    this.deviceId.value = deviceId;
    localStorage.setItem(DEVICE_KEY, deviceId);
    const wasSending = this.sending.value === 'sending';
    if (wasSending) await this.#unpublishTrack();
    await this.enable();
    if (wasSending) await this.#publishTrack();
  }

  async #capture(deviceId: string | null): Promise<void> {
    this.#stopCapture();
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        ...(deviceId !== null ? { deviceId: { exact: deviceId } } : {}),
        ...captureConstraints(this.processing.value, this.voiceIsolationSupported),
        channelCount: 1,
      },
    });
    this.#stream = stream;
    this.#deviceLost = false;
    const input = stream.getAudioTracks()[0];
    // Unplugged, or taken by the system: capture again rather than send silence.
    input?.addEventListener('ended', () => {
      if (this.#stream === stream) void this.#recoverInput();
    });
    this.trackMuted.value = input?.muted === true;
    input?.addEventListener('mute', () => {
      if (this.#stream === stream) this.trackMuted.value = true;
    });
    input?.addEventListener('unmute', () => {
      if (this.#stream === stream) this.trackMuted.value = false;
    });
    const used = input?.getSettings().deviceId;
    if (used !== undefined && used !== '') this.deviceId.value = used;

    const context = new AudioContext();
    this.#context = context;
    this.#nodes = await buildChain(context, stream, (open) => {
      this.gateClosed.value = !open;
    });
    this.gateUnavailable.value = this.#nodes.gate === null;
    this.#applyChain();
    // A context that wakes later (after a tap) swaps the processed track in.
    context.addEventListener('statechange', () => {
      if (this.#context === context) void this.#syncSentTrack();
    });
    const nodes = this.#nodes;
    const inSamples = new Float32Array(nodes.inputMeter.fftSize);
    const outSamples = new Float32Array(nodes.outputMeter.fftSize);
    const rmsOf = (analyser: AnalyserNode, samples: Float32Array<ArrayBuffer>): number => {
      analyser.getFloatTimeDomainData(samples);
      let sum = 0;
      for (const s of samples) sum += s * s;
      return Math.sqrt(sum / samples.length);
    };
    this.#meterTimer = setInterval(() => {
      const inRms = rmsOf(nodes.inputMeter, inSamples);
      // While the chain is off (or waiting to start), what is sent is the raw input.
      const processed = chainActive(this.processing.value) && context.state === 'running';
      const rms = processed ? rmsOf(nodes.outputMeter, outSamples) : inRms;
      // −60 dBFS … 0 dBFS → 0 … 1, so quiet speech still moves the meter.
      this.inputLevel.value = meterOfRms(inRms);
      this.level.value = meterOfRms(rms);
      this.limitingDb.value = processed && limiterOn(this.processing.value) ? -nodes.limiter.reduction : 0;
      const now = Date.now();
      if (rms >= SIGNAL_RMS) this.#lastSignalAt = now;
      this.hasSignal.value = now - this.#lastSignalAt < 1500;
    }, 80);
  }

  /** Sets every node of our chain from the current choice and wires only the ones in use. */
  #applyChain(): void {
    const n = this.#nodes;
    if (!n) return;
    const p = this.processing.value;
    const now = n.gain.context.currentTime;
    n.gain.gain.setTargetAtTime(gainOfDb(p.gainDb), now, 0.02);
    if (p.highPass > 0) n.highPass.frequency.setValueAtTime(p.highPass, now);
    if (p.gate !== null) n.gate?.port.postMessage({ threshold: p.gate });
    if (p.gate === null) this.gateClosed.value = false;

    const chain: AudioNode[] = [n.gain];
    if (p.highPass > 0) chain.push(n.highPass);
    if (p.gate !== null && n.gate) chain.push(n.gate);
    if (p.compressor) chain.push(n.compressor);
    if (limiterOn(p)) chain.push(n.limiter);
    chain.push(n.outputMeter);
    for (const node of [n.gain, n.highPass, n.gate, n.compressor, n.limiter, n.outputMeter]) node?.disconnect();
    for (let i = 1; i < chain.length; i++) {
      const from = chain[i - 1];
      const to = chain[i];
      if (from && to) from.connect(to);
    }
    n.outputMeter.connect(n.destination);
  }

  /** The track that should be sent now: the chain's output when it is on and running, else the raw input. */
  #trackToSend(): MediaStreamTrack | undefined {
    const raw = this.#stream?.getAudioTracks()[0];
    const active = chainActive(this.processing.value);
    const running = this.#context?.state === 'running';
    this.processingWaiting.value = active && !running && raw !== undefined;
    if (!active || !running || !this.#nodes) return raw;
    return this.#nodes.destination.stream.getAudioTracks()[0] ?? raw;
  }

  /** While sending, swaps raw ↔ processed in place (no new publication, no gap for listeners). */
  async #syncSentTrack(): Promise<void> {
    const wanted = this.#trackToSend();
    const published = this.#publication?.track;
    if (!wanted || !published || published.mediaStreamTrack === wanted) return;
    try {
      // userProvidedTrack: LiveKit must not stop or re-capture our tracks.
      await published.replaceTrack(wanted, { userProvidedTrack: true });
    } catch {
      /* the next capture or publish sends the right one */
    }
  }

  async #listDevices(): Promise<void> {
    const all = await navigator.mediaDevices.enumerateDevices();
    this.devices.value = all.filter((d) => d.kind === 'audioinput' && d.deviceId !== '');
  }

  #stopCapture(): void {
    if (this.#meterTimer !== null) clearInterval(this.#meterTimer);
    this.#meterTimer = null;
    for (const track of this.#nodes?.destination.stream.getTracks() ?? []) track.stop();
    this.#nodes = null;
    void this.#context?.close();
    this.#context = null;
    for (const track of this.#stream?.getTracks() ?? []) track.stop();
    this.#stream = null;
    this.level.value = 0;
    this.inputLevel.value = 0;
    this.limitingDb.value = 0;
    this.gateClosed.value = false;
    this.hasSignal.value = false;
  }

  /** Joins the church's room and sends the microphone to the translator. */
  async publish(): Promise<void> {
    this.#wantSending = true;
    // A tap on "Try again" goes now; the backoff count stays, in case it fails again.
    this.#sendRetry.cancel();
    await this.#connect();
  }

  async #connect(): Promise<void> {
    if (this.sending.value === 'sending' || this.sending.value === 'connecting') return;
    if (!this.#stream && !(await this.enable())) return;
    this.sending.value = 'connecting';
    this.failure.value = null;
    this.retrying.value = false;
    try {
      // Fetch the LiveKit client while the token is asked for; a failed download counts as a failed connection (retried).
      const loading = import('livekit-client');
      loading.catch(() => undefined);
      const { livekit } = await api.operatorToken();
      const { Room, RoomEvent, ConnectionQuality } = await loading;
      if (!this.#wantSending) {
        this.sending.value = 'idle';
        return;
      }
      // Not LiveKit's own page-leave handling: see the top of this file.
      const room = new Room({ disconnectOnPageLeave: false });
      await room.connect(livekit.url, livekit.token, { autoSubscribe: false });
      // Only the server's worker may hear the microphone itself. Listeners hear
      // the translations, and during a song the original the worker relays only
      // then: never the mic directly, so the sound is not open outside songs.
      room.localParticipant.setTrackSubscriptionPermissions(false, [{ participantIdentity: WORKER_IDENTITY, allowAll: true }]);
      this.#room = room;
      // The room reconnects by itself through short breaks; this fires only when it gave up.
      room.on(RoomEvent.Disconnected, () => {
        if (this.#room !== room) return;
        this.#room = null;
        this.#publication = null;
        this.#stopStats();
        this.onLinkEvent?.({ kind: 'op_lost' });
        this.#failed('disconnected', true);
      });
      // LIVE-STATUS: reconnects and LiveKit's own judgement of this connection.
      let reconnectingAt: number | null = null;
      room.on(RoomEvent.Reconnecting, () => {
        if (this.#room !== room) return;
        reconnectingAt = Date.now();
        this.reconnects.value += 1;
        this.onLinkEvent?.({ kind: 'op_reconnecting' });
      });
      room.on(RoomEvent.Reconnected, () => {
        if (this.#room !== room) return;
        this.onLinkEvent?.({ kind: 'op_reconnected', ms: reconnectingAt !== null ? Date.now() - reconnectingAt : 0 });
        reconnectingAt = null;
      });
      room.on(RoomEvent.ConnectionQualityChanged, (quality, participant) => {
        if (this.#room !== room || participant.identity !== room.localParticipant.identity) return;
        const q: Quality = quality === ConnectionQuality.Excellent ? 'excellent' : quality === ConnectionQuality.Good ? 'good' : quality === ConnectionQuality.Poor ? 'poor' : quality === ConnectionQuality.Lost ? 'lost' : 'unknown';
        const was = this.link.value.quality;
        this.link.value = { ...this.link.value, quality: q };
        // Told when it gets bad, and when it is good again after that.
        const bad = (x: Quality): boolean => x === 'poor' || x === 'lost';
        if (bad(q) !== bad(was) && (bad(q) || bad(was))) this.onLinkEvent?.({ kind: 'op_quality', code: q });
      });
      await this.#publishTrack();
      this.sending.value = 'sending';
      this.#startStats();
      this.#sendRetry.reset();
    } catch (err) {
      void this.#room?.disconnect();
      this.#room = null;
      // A refusal from our own server carries a code the screen can word; anything else is the connection.
      const code = err instanceof ApiError ? err.code : err instanceof Error ? err.message : String(err);
      // Our server saying no (not signed in, no permission) will say no again: wait for the operator.
      const final = err instanceof ApiError && err.status >= 400 && err.status < 500 && err.status !== 408 && err.status !== 429;
      this.#failed(code, !final);
    }
  }

  /** LIVE-STATUS: reads the sender's WebRTC statistics every couple of seconds while sending. */
  #startStats(): void {
    this.#stopStats();
    this.#statsTimer = setInterval(() => {
      void this.#readStats();
    }, STATS_MS);
  }

  #stopStats(): void {
    if (this.#statsTimer !== null) clearInterval(this.#statsTimer);
    this.#statsTimer = null;
    this.#lastReading = null;
    this.link.value = NO_LINK;
  }

  async #readStats(): Promise<void> {
    const track = this.#publication?.track as { getSenderStats?: () => Promise<{ bytesSent?: number; packetsSent?: number; packetsLost?: number; roundTripTime?: number } | undefined> } | undefined;
    if (!track?.getSenderStats) return;
    try {
      const stats = await track.getSenderStats();
      if (!stats) return;
      const reading: SenderReading = { at: Date.now(), bytesSent: stats.bytesSent, packetsSent: stats.packetsSent, packetsLost: stats.packetsLost, roundTripTime: stats.roundTripTime };
      const figures = senderFigures(this.#lastReading, reading);
      this.#lastReading = reading;
      this.link.value = { quality: this.link.value.quality, rttMs: figures.rttMs ?? this.link.value.rttMs, lossPct: figures.lossPct ?? this.link.value.lossPct, upKbps: figures.upKbps ?? this.link.value.upKbps };
    } catch {
      /* statistics are best effort */
    }
  }

  #failed(code: string, retry: boolean): void {
    this.sending.value = 'failed';
    this.failure.value = code;
    if (!retry || !this.#wantSending) {
      this.retrying.value = false;
      return;
    }
    this.retrying.value = true;
    this.#sendRetry.schedule(() => {
      if (this.#wantSending && this.sending.value === 'failed') void this.#connect();
    });
  }

  /** The input device ended: capture again (the remembered device, else the default) and send the new track. */
  #recoverInput(): Promise<void> {
    this.#recovering ??= this.#doRecoverInput().finally(() => {
      this.#recovering = null;
    });
    return this.#recovering;
  }

  async #doRecoverInput(): Promise<void> {
    this.#deviceRetry.cancel();
    const wasPublished = this.#publication !== null;
    if (wasPublished) await this.#unpublishTrack().catch(() => undefined);
    try {
      await this.#captureWithFallback();
      this.permission.value = 'granted';
      this.#deviceRetry.reset();
    } catch {
      this.#stopCapture();
      this.#deviceLost = true;
      this.permission.value = 'none';
      // Nothing to capture right now: look again later, and at once when a device is plugged in.
      this.#deviceRetry.schedule(() => {
        void this.#recoverInput();
      });
      return;
    }
    await this.#listDevices().catch(() => undefined);
    if (this.#room && (wasPublished || this.#wantSending)) {
      try {
        await this.#publishTrack();
      } catch {
        const room = this.#room;
        this.#room = null;
        void room.disconnect();
        this.#failed('disconnected', true);
      }
    }
  }

  async #captureWithFallback(): Promise<void> {
    const remembered = localStorage.getItem(DEVICE_KEY);
    try {
      await this.#capture(remembered);
    } catch (err) {
      const name = err instanceof DOMException ? err.name : '';
      if (remembered === null || (name !== 'OverconstrainedError' && name !== 'NotFoundError')) throw err;
      // The chosen device is gone: use the default one until it comes back.
      await this.#capture(null);
    }
  }

  async #deviceChanged(): Promise<void> {
    if (this.permission.value !== 'granted' && !this.#deviceLost) return;
    await this.#listDevices().catch(() => undefined);
    if (this.#deviceLost) {
      await this.#recoverInput();
      return;
    }
    // The remembered device is back while another one is in use: switch back to it.
    const remembered = localStorage.getItem(DEVICE_KEY);
    if (remembered !== null && remembered !== this.deviceId.value && this.devices.value.some((d) => d.deviceId === remembered)) {
      await this.#recoverInput();
    }
  }

  async #publishTrack(): Promise<void> {
    const track = this.#trackToSend();
    if (!track || !this.#room) return;
    // Speech must not be cut by discontinuous transmission; redundancy rides out packet loss.
    const { Track } = await import('livekit-client'); // already loaded by #connect
    this.#publication = await this.#room.localParticipant.publishTrack(track, { name: 'mic', source: Track.Source.Microphone, dtx: false, red: true });
  }

  async #unpublishTrack(): Promise<void> {
    const track = this.#publication?.track;
    this.#publication = null;
    // stopOnUnpublish=false: the captured stream stays alive for the meter.
    if (track && this.#room) await this.#room.localParticipant.unpublishTrack(track, false);
  }

  async unpublish(): Promise<void> {
    this.#wantSending = false;
    this.#sendRetry.reset();
    this.retrying.value = false;
    await this.#unpublishTrack().catch(() => undefined);
    await this.#room?.disconnect().catch(() => undefined);
    this.#room = null;
    this.#stopStats();
    this.sending.value = 'idle';
  }

  dispose(): void {
    navigator.mediaDevices.removeEventListener('devicechange', this.#onDeviceChange);
    document.removeEventListener('pointerdown', this.#onTap, true);
    document.removeEventListener('visibilitychange', this.#onVisible);
    window.removeEventListener('pagehide', this.#onPageHide);
    window.removeEventListener('pageshow', this.#onPageShow);
    this.#deviceRetry.reset();
    void this.unpublish();
    this.#stopCapture();
  }
}

interface ChainNodes {
  readonly inputMeter: AnalyserNode;
  readonly gain: GainNode;
  readonly highPass: BiquadFilterNode;
  /** Null where AudioWorklet is missing or would not load: the gate is then skipped. */
  readonly gate: AudioWorkletNode | null;
  readonly compressor: DynamicsCompressorNode;
  readonly limiter: DynamicsCompressorNode;
  readonly outputMeter: AnalyserNode;
  readonly destination: MediaStreamAudioDestinationNode;
}

/** Loads the noise gate into this capture's audio context. */
async function loadGate(context: AudioContext, onOpen: (open: boolean) => void): Promise<AudioWorkletNode | null> {
  try {
    const url = URL.createObjectURL(new Blob([gateWorkletSource()], { type: 'text/javascript' }));
    try {
      await context.audioWorklet.addModule(url);
    } finally {
      URL.revokeObjectURL(url);
    }
    const node = new AudioWorkletNode(context, GATE_PROCESSOR, { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
    node.port.onmessage = (e: MessageEvent<{ open?: boolean }>) => {
      if (typeof e.data.open === 'boolean') onOpen(e.data.open);
    };
    return node;
  } catch {
    return null;
  }
}

/**
 * Our chain's nodes, built once per capture. Settings for speech, not music:
 * the compressor evens out a speaker who moves away from the microphone
 * (−24 dB, 3:1, soft knee); the limiter only catches peaks (−3 dB, 20:1, fast).
 */
async function buildChain(context: AudioContext, stream: MediaStream, onGateOpen: (open: boolean) => void): Promise<ChainNodes> {
  const source = context.createMediaStreamSource(stream);
  const inputMeter = context.createAnalyser();
  inputMeter.fftSize = 1024;
  source.connect(inputMeter);
  const gain = context.createGain();
  source.connect(gain);
  const highPass = context.createBiquadFilter();
  highPass.type = 'highpass';
  highPass.Q.value = Math.SQRT1_2;
  const compressor = context.createDynamicsCompressor();
  compressor.threshold.value = -24;
  compressor.knee.value = 12;
  compressor.ratio.value = 3;
  compressor.attack.value = 0.01;
  compressor.release.value = 0.25;
  const limiter = context.createDynamicsCompressor();
  limiter.threshold.value = -3;
  limiter.knee.value = 0;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.002;
  limiter.release.value = 0.1;
  const outputMeter = context.createAnalyser();
  outputMeter.fftSize = 1024;
  const destination = context.createMediaStreamDestination();
  destination.channelCount = 1;
  const gate = await loadGate(context, onGateOpen);
  return { inputMeter, gain, highPass, gate, compressor, limiter, outputMeter, destination };
}
