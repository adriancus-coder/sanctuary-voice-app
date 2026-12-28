/**
 * One live service per church, created on demand and torn down when it stops.
 *
 * The registry is the seam between the HTTP/WebSocket layer and `LiveService`:
 * routes ask it to start/stop a church's service and to add or drop a consumer;
 * it owns the pump timer that drives output frames and wires every service event
 * onto the app's realtime hub so listeners and operators see state and text.
 *
 * The engine and media transport are supplied by factories so the whole thing is
 * driven in tests by a mock engine and an in-memory transport with a manual
 * pump; in production the defaults build the Gemini engine and the LiveKit worker
 * transport from config.
 */
import type { Engine } from '../../engine-test/types.ts';
import { GeminiLiveTranslateEngine } from '../../engine-test/engines/gemini.ts';
import type { Config } from '../config.ts';
import type { Logger } from '../logger.ts';
import { LiveService, NO_SONG_PAUSE, type ConsumerKind, type ServiceSnapshot, type SongPauseView } from './service.ts';
import type { MediaTransport } from './transport.ts';
import { createLiveKitTransport } from './transport-livekit.ts';
import { wallClockScheduler } from './pump-clock.ts';
import { requireLiveKit } from './livekit.ts';
import { AppError } from '../errors.ts';
import type { SilenceMode } from '../../lib/silence-saving.ts';
import { RealtimeHub } from './realtime.ts';
import type { LiveEventInput } from './event-log.ts';
import type { StreamDiagnostics } from './service.ts';

/**
 * Source languages the speaker may use when the church has not set its own
 * (church_settings.speaker_languages, audit H10). The first is the usual one.
 */
export const DEFAULT_SOURCE_CANDIDATES = ['ro', 'nb'] as const;
const DEFAULT_FRAME_MS = 20;

export interface PumpScheduler {
  /** Begins calling `fn` every `ms`; returns a function that stops it. */
  start(fn: () => void, ms: number): () => void;
}

// A bare setInterval runs slower than real time; see pump-clock.ts.
const intervalScheduler: PumpScheduler = wallClockScheduler();

export type EngineFactory = (churchId: string) => Engine;
/** `onEvent` gets the transport's own events (the microphone joining, LiveKit reconnecting). */
export type TransportFactory = (churchId: string, onEvent?: (event: LiveEventInput) => void) => MediaTransport;

export interface RegistryOptions {
  readonly config: Config;
  readonly log: Logger;
  readonly hub: RealtimeHub;
  readonly engineFactory?: EngineFactory;
  readonly transportFactory?: TransportFactory;
  readonly scheduler?: PumpScheduler;
  readonly sourceCandidates?: readonly string[];
  /** The church's own speaker languages; when absent or empty, `sourceCandidates` apply. */
  readonly speakerLanguagesOf?: (churchId: string) => readonly string[];
  readonly frameMs?: number;
  /** How long a language keeps running after its last consumer left (see LiveService); tests pass 0. */
  readonly lingerMs?: number;
  /** The engine instructions (religious context + glossary) for a church's target language. */
  readonly instructionsFor?: (churchId: string, language: string) => string | undefined;
  /** The voice the team chose for a church's language; null = the speaker's own. */
  readonly voiceFor?: (churchId: string, language: string) => string | null;
  /** LIVE-STATUS: where live events go (the event log: a log line and a row). */
  readonly recordEvent?: (churchId: string, event: LiveEventInput) => void;
  /** SILENCE-GENTLE: the church's "Economie la liniște". */
  readonly silenceModeOf?: (churchId: string) => SilenceMode;
  /** GEMINI-SAVE: audio sent to a language's engine session (engine-usage.ts counts it). */
  readonly onAudioSent?: (churchId: string, language: string, ms: number) => void;
}

/** What a follower of the live services is told. Every callback is optional. */
export interface LiveTap {
  onStarted?(churchId: string): void;
  onStopped?(churchId: string): void;
  onState?(churchId: string, snapshot: ServiceSnapshot): void;
  onText?(churchId: string, e: { language: string; text: string; final: boolean; entry: number }): void;
  onSourceText?(churchId: string, e: { text: string; final: boolean; entry: number }): void;
}

interface Entry {
  readonly service: LiveService;
  stopPump: () => void;
}

function stoppedSnapshot(churchId: string, songPause: SongPauseView = NO_SONG_PAUSE): ServiceSnapshot {
  return { churchId, running: false, startedAtMs: null, source: null, languages: [], songPause, songOriginal: false, halted: false, waitingForVoice: false };
}

/**
 * The real engine. Without its key a Start must fail with a reason the
 * operator can read, not leave every language "reconnecting" for ever.
 */
function geminiEngine(config: Config): Engine {
  if (!config.features.engine) throw new AppError(503, 'engine_unavailable', 'The translation engine has no API key on this server.');
  // Without a preset the engine follows the speaker's own voice; the team may choose one per language (src/lib/voices.ts).
  return new GeminiLiveTranslateEngine({ echoTargetLanguage: false });
}

export class LiveServiceRegistry {
  readonly #config: Config;
  readonly #log: Logger;
  readonly #hub: RealtimeHub;
  readonly #engineFactory: EngineFactory;
  readonly #transportFactory: TransportFactory;
  readonly #scheduler: PumpScheduler;
  readonly #sourceCandidates: readonly string[];
  readonly #speakerLanguagesOf: ((churchId: string) => readonly string[]) | undefined;
  readonly #frameMs: number;
  readonly #lingerMs: number | undefined;
  readonly #instructionsFor: ((churchId: string, language: string) => string | undefined) | undefined;
  readonly #voiceFor: (churchId: string, language: string) => string | null;
  readonly #recordEvent: (churchId: string, event: LiveEventInput) => void;
  readonly #silenceModeOf: ((churchId: string) => SilenceMode) | undefined;
  readonly #onAudioSent: ((churchId: string, language: string, ms: number) => void) | undefined;
  readonly #entries = new Map<string, Entry>();
  readonly #taps: LiveTap[] = [];
  /** Starts in flight, so concurrent start requests for one church share one. */
  readonly #starting = new Map<string, Promise<void>>();
  /** Per church: the speech pause during songs, kept across a stop so a Start mid-song starts paused. */
  readonly #songPauses = new Map<string, SongPauseView>();
  /** Churches whose original sound at songs is wanted now (a song is on and the church allows it). */
  readonly #songOriginals = new Set<string>();

  constructor(options: RegistryOptions) {
    this.#config = options.config;
    this.#log = options.log;
    this.#hub = options.hub;
    this.#engineFactory = options.engineFactory ?? (() => geminiEngine(this.#config));
    this.#transportFactory =
      options.transportFactory ?? ((churchId, onEvent) => createLiveKitTransport({ config: requireLiveKit(this.#config.livekit), churchId, log: this.#log, ...(onEvent ? { onEvent } : {}) }));
    this.#scheduler = options.scheduler ?? intervalScheduler;
    this.#sourceCandidates = options.sourceCandidates ?? DEFAULT_SOURCE_CANDIDATES;
    this.#speakerLanguagesOf = options.speakerLanguagesOf;
    this.#frameMs = options.frameMs ?? DEFAULT_FRAME_MS;
    this.#lingerMs = options.lingerMs;
    this.#instructionsFor = options.instructionsFor;
    this.#voiceFor = options.voiceFor ?? (() => null);
    this.#recordEvent = options.recordEvent ?? ((): void => undefined);
    this.#onAudioSent = options.onAudioSent;
    this.#silenceModeOf = options.silenceModeOf;
  }

  /** LIVE-STATUS: writes one live event for a church (see event-log.ts). */
  recordEvent(churchId: string, event: LiveEventInput): void {
    this.#recordEvent(churchId, event);
  }

  /** LIVE-STATUS: the church's streams as the status card shows them; empty while stopped. */
  diagnostics(churchId: string): StreamDiagnostics[] {
    return this.#entries.get(churchId)?.service.diagnostics() ?? [];
  }

  /** Lets another part of the server (the worship bridge) follow every church's live service. */
  tap(tap: LiveTap): void {
    this.#taps.push(tap);
  }

  isRunning(churchId: string): boolean {
    return this.#entries.get(churchId)?.service.running ?? false;
  }

  snapshot(churchId: string): ServiceSnapshot {
    return this.#entries.get(churchId)?.service.snapshot() ?? stoppedSnapshot(churchId, this.#songPauses.get(churchId));
  }

  /** The languages the church's speaker uses, the usual one first. */
  speakerLanguages(churchId: string): readonly string[] {
    const own = this.#speakerLanguagesOf?.(churchId) ?? [];
    return own.length > 0 ? own : this.#sourceCandidates;
  }

  /** The church changed its speaker languages: a running service follows at once. */
  refreshSpeakerLanguages(churchId: string): void {
    this.#entries.get(churchId)?.service.setSourceLanguages(this.speakerLanguages(churchId));
  }

  /** The owner changed "Economie la liniște": a running service follows at once. */
  setSilenceMode(churchId: string, mode: SilenceMode): void {
    this.#entries.get(churchId)?.service.setSilenceMode(mode);
  }

  /** Whether the microphone is being sent right now, as far as silence goes; null while stopped. */
  silenceGateOpen(churchId: string): boolean | null {
    return this.#entries.get(churchId)?.service.silenceGateOpen ?? null;
  }

  /** Pauses or resumes the translation of the speech during a song (see `SongPause`). */
  setSongPause(churchId: string, view: SongPauseView): void {
    if (view.song || view.paused) this.#songPauses.set(churchId, view);
    else this.#songPauses.delete(churchId);
    const entry = this.#entries.get(churchId);
    if (entry) entry.service.setSongPause(view);
    else this.#hub.broadcastState(churchId, stoppedSnapshot(churchId, view));
  }

  /**
   * Whether the operator's own sound goes to the room now: on while a song is on
   * and the church allows it, off otherwise (see LiveService.setSongOriginal).
   */
  setSongOriginal(churchId: string, on: boolean): void {
    if (on) this.#songOriginals.add(churchId);
    else this.#songOriginals.delete(churchId);
    this.#entries.get(churchId)?.service.setSongOriginal(on);
  }

  async start(churchId: string): Promise<ServiceSnapshot> {
    const existing = this.#entries.get(churchId);
    if (existing) return existing.service.snapshot();
    const inflight = this.#starting.get(churchId);
    if (inflight) {
      await inflight;
      return this.snapshot(churchId);
    }
    const promise = this.#create(churchId);
    this.#starting.set(churchId, promise);
    try {
      await promise;
    } finally {
      this.#starting.delete(churchId);
    }
    return this.snapshot(churchId);
  }

  async #create(churchId: string): Promise<void> {
    // Build the transport first: its factory throws 503 when LiveKit is absent,
    // so a misconfigured server fails the Start request cleanly before anything
    // else is allocated.
    const record = (event: LiveEventInput): void => {
      this.#recordEvent(churchId, event);
    };
    const transport = this.#transportFactory(churchId, record);
    const engine = this.#engineFactory(churchId);
    const service = new LiveService({
      churchId,
      engine,
      transport,
      sourceCandidates: this.speakerLanguages(churchId),
      silence: this.#config.liveSilence,
      ...(this.#silenceModeOf ? { silenceMode: this.#silenceModeOf(churchId) } : {}),
      frameMs: this.#frameMs,
      ...(this.#lingerMs !== undefined ? { lingerMs: this.#lingerMs } : {}),
      maxSessions: this.#config.liveMaxSessions,
      ...(this.#instructionsFor !== undefined ? { instructionsFor: (language: string) => this.#instructionsFor?.(churchId, language) } : {}),
      voiceFor: (language) => this.#voiceFor(churchId, language),
      events: {
        onEvent: record,
        onAudioSent: (e) => {
          this.#onAudioSent?.(churchId, e.language, e.ms);
        },
        onState: (snapshot) => {
          this.#hub.broadcastState(churchId, snapshot);
          for (const tap of this.#taps) tap.onState?.(churchId, snapshot);
        },
        onText: (e) => {
          this.#hub.sendText(churchId, e.language, e.text, e.final, e.entry);
          for (const tap of this.#taps) tap.onText?.(churchId, e);
        },
        onSourceText: (e) => {
          this.#hub.sendSourceText(churchId, e.text, e.final, e.entry);
          for (const tap of this.#taps) tap.onSourceText?.(churchId, e);
        },
        onMark: (e) => {
          this.#hub.toLanguage(churchId, e.language, { t: 'mark', seq: e.seq, atMs: e.atMs });
        },
        onNotice: (e) => {
          this.#log.info('live notice', { churchId, language: e.language ?? null, level: e.level, message: e.message });
        },
      },
    });
    const songPause = this.#songPauses.get(churchId);
    if (songPause) service.setSongPause(songPause);
    if (this.#songOriginals.has(churchId)) service.setSongOriginal(true);
    await service.start();
    const stopPump = this.#scheduler.start(() => {
      service.pump();
    }, this.#frameMs);
    this.#entries.set(churchId, { service, stopPump });
    this.#log.info('live service started', { churchId });
    record({ kind: 'service_start', detail: `listeners waiting=${String(this.#hub.consumers(churchId).length)}` });
    // People open the page before the service starts: whoever is already
    // connected becomes a consumer now, so their language starts translating.
    for (const c of this.#hub.consumers(churchId)) {
      void service.addConsumer(c.language, c.id, c.role).catch((err: unknown) => {
        this.#log.warn('live addConsumer failed', { churchId, language: c.language, error: String(err) });
      });
    }
    for (const tap of this.#taps) tap.onStarted?.(churchId);
  }

  async stop(churchId: string, why = 'team'): Promise<ServiceSnapshot> {
    const entry = this.#entries.get(churchId);
    if (!entry) return stoppedSnapshot(churchId, this.#songPauses.get(churchId));
    this.#entries.delete(churchId);
    entry.stopPump();
    const startedAt = entry.service.snapshot().startedAtMs;
    await entry.service.stop();
    this.#log.info('live service stopped', { churchId });
    this.#recordEvent(churchId, { kind: 'service_stop', code: why, ms: startedAt !== null ? Date.now() - startedAt : null, detail: startedAt !== null ? `ran ${String(Math.round((Date.now() - startedAt) / 60000))} min` : null });
    for (const tap of this.#taps) tap.onStopped?.(churchId);
    return stoppedSnapshot(churchId, this.#songPauses.get(churchId));
  }

  /**
   * Registers a consumer for a language. Before the service runs this does
   * nothing: whoever is connected then is registered by `#create` when Start is
   * pressed, so the caller may connect before or after Start.
   */
  async addConsumer(churchId: string, language: string, consumerId: string, kind: ConsumerKind): Promise<void> {
    const entry = this.#entries.get(churchId);
    if (!entry) return;
    await entry.service.addConsumer(language, consumerId, kind);
  }

  removeConsumer(churchId: string, language: string, consumerId: string): void {
    this.#entries.get(churchId)?.service.removeConsumer(language, consumerId);
  }

  /** The team's "fix the delay": see `LiveService.jumpToLive`. Null when the service or language is not running. */
  jumpToLive(churchId: string, language: string): number | null {
    return this.#entries.get(churchId)?.service.jumpToLive(language) ?? null;
  }

  /** The team's "fix the delay": see `LiveService.restartLanguage`. */
  async restartLanguage(churchId: string, language: string): Promise<boolean> {
    const entry = this.#entries.get(churchId);
    if (!entry) return false;
    return entry.service.restartLanguage(language);
  }

  /** GEMINI-SAVE: "Repornește" after Google's credit ran out: see `LiveService.resume`. */
  async resume(churchId: string): Promise<boolean> {
    return (await this.#entries.get(churchId)?.service.resume()) ?? false;
  }

  /** The team chose another voice for a language: a running session follows at once. */
  async applyVoice(churchId: string, language: string): Promise<void> {
    await this.#entries.get(churchId)?.service.applyVoice(language);
  }

  async stopAll(): Promise<void> {
    await Promise.all([...this.#entries.keys()].map((id) => this.stop(id, 'shutdown')));
  }
}
