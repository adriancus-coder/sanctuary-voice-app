/**
 * The operator's microphone: choosing the device, showing its level, and
 * sending it to the church's room for translation.
 *
 * The same captured stream feeds both the level meter and the published track,
 * so what the meter shows is what the translator hears. Voice processing (echo
 * cancellation, noise suppression, automatic gain) is turned off: the input is
 * normally a feed from the mixing desk, and processing meant for calls would
 * pump and clip it.
 *
 * It recovers by itself: when the room is lost or the first connection fails it
 * tries again with backoff (1 s … 30 s) for as long as the operator wants to send;
 * when the input device ends (unplugged, taken by another app) it captures again,
 * falling back to the default input, and publishes the new track; and when a
 * device is plugged in (`devicechange`) it picks the remembered one back up.
 *
 * Sending is NOT verified against a live LiveKit project in this environment
 * (no credentials); it is written to the documented livekit-client v2 API.
 */
import { signal } from '@preact/signals';
// Types only: the LiveKit client (about 620 KB) is loaded when the microphone is first sent, not with the page.
import type { Room, LocalTrackPublication } from 'livekit-client';
import { api, ApiError } from './api.ts';
import { Backoff } from './backoff.ts';

export type MicPermission = 'unknown' | 'granted' | 'blocked' | 'none';
export type MicSending = 'idle' | 'connecting' | 'sending' | 'failed';

const DEVICE_KEY = 'sv.team.mic';
const ENABLED_KEY = 'sv.team.micOn';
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

  #stream: MediaStream | null = null;
  #context: AudioContext | null = null;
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

  constructor() {
    navigator.mediaDevices.addEventListener('devicechange', this.#onDeviceChange);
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
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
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
    const used = input?.getSettings().deviceId;
    if (used !== undefined && used !== '') this.deviceId.value = used;

    const context = new AudioContext();
    const analyser = context.createAnalyser();
    analyser.fftSize = 1024;
    context.createMediaStreamSource(stream).connect(analyser);
    this.#context = context;
    const samples = new Float32Array(analyser.fftSize);
    this.#meterTimer = setInterval(() => {
      analyser.getFloatTimeDomainData(samples);
      let sum = 0;
      for (const s of samples) sum += s * s;
      const rms = Math.sqrt(sum / samples.length);
      // −60 dBFS … 0 dBFS → 0 … 1, so quiet speech still moves the meter.
      const db = rms > 0 ? 20 * Math.log10(rms) : -100;
      this.level.value = Math.max(0, Math.min(1, (db + 60) / 60));
      const now = Date.now();
      if (rms >= SIGNAL_RMS) this.#lastSignalAt = now;
      this.hasSignal.value = now - this.#lastSignalAt < 1500;
    }, 80);
  }

  async #listDevices(): Promise<void> {
    const all = await navigator.mediaDevices.enumerateDevices();
    this.devices.value = all.filter((d) => d.kind === 'audioinput' && d.deviceId !== '');
  }

  #stopCapture(): void {
    if (this.#meterTimer !== null) clearInterval(this.#meterTimer);
    this.#meterTimer = null;
    void this.#context?.close();
    this.#context = null;
    for (const track of this.#stream?.getTracks() ?? []) track.stop();
    this.#stream = null;
    this.level.value = 0;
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
      const { Room, RoomEvent } = await loading;
      if (!this.#wantSending) {
        this.sending.value = 'idle';
        return;
      }
      const room = new Room();
      await room.connect(livekit.url, livekit.token, { autoSubscribe: false });
      this.#room = room;
      // The room reconnects by itself through short breaks; this fires only when it gave up.
      room.on(RoomEvent.Disconnected, () => {
        if (this.#room !== room) return;
        this.#room = null;
        this.#publication = null;
        this.#failed('disconnected', true);
      });
      await this.#publishTrack();
      this.sending.value = 'sending';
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
    const track = this.#stream?.getAudioTracks()[0];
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
    this.sending.value = 'idle';
  }

  dispose(): void {
    navigator.mediaDevices.removeEventListener('devicechange', this.#onDeviceChange);
    this.#deviceRetry.reset();
    void this.unpublish();
    this.#stopCapture();
  }
}
