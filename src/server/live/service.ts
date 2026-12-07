/**
 * The live translation service for one church.
 *
 * It ties together the engine (one session per target language, behind the
 * reused engine interface), the media transport (operator mic in, one translated
 * track per language out) and the pacer (keeping each language's audio at the
 * live edge). Its defining rules:
 *
 *   - a language's engine session exists only while that language has at least
 *     one consumer (a listener, a line-out or a worship screen). No consumers =
 *     no session = no cost;
 *   - while the detected source equals a target, that target's audio is muted
 *     and its listeners are told the speaker speaks their language;
 *   - the Gemini adapter's reconnect/resumption handles engine drops and the
 *     ~10-minute connection limit; this surfaces the connection state to the
 *     operator but keeps serving from the queue across a reconnect.
 *
 * It depends only on the `Engine` and `MediaTransport` interfaces, so the whole
 * thing runs in a test on the mock engine and an in-memory transport.
 */
import type { Engine, EngineSession, SessionEvent } from '../../engine-test/types.ts';
import { AudioPacer, type PacingEvent } from './pacing.ts';
import { SourceLanguageState } from './language.ts';
import type { MediaTransport, MicStream, TrackSink } from './transport.ts';

export type ConsumerKind = 'listener' | 'line-out' | 'worship';
const DEFAULT_FRAME_MS = 20;

export interface LanguageSnapshot {
  readonly language: string;
  readonly consumers: number;
  readonly active: boolean;
  readonly connected: boolean;
  readonly muted: boolean;
  readonly lagMs: number;
  readonly speed: number;
  readonly droppedMs: number;
}

export interface ServiceSnapshot {
  readonly churchId: string;
  readonly running: boolean;
  readonly source: string | null;
  readonly languages: readonly LanguageSnapshot[];
}

export interface LiveServiceEvents {
  onText?(e: { language: string; text: string; final: boolean }): void;
  onSourceText?(e: { text: string; final: boolean }): void;
  onState?(snapshot: ServiceSnapshot): void;
  onNotice?(e: { language?: string; message: string; level: 'info' | 'warn' }): void;
}

export interface LiveServiceOptions {
  readonly churchId: string;
  readonly engine: Engine;
  readonly transport: MediaTransport;
  readonly sourceCandidates: readonly string[];
  readonly frameMs?: number;
  readonly events?: LiveServiceEvents;
}

function bufferToInt16(buf: Buffer): Int16Array {
  const out = new Int16Array(Math.floor(buf.length / 2));
  for (let i = 0; i < out.length; i++) out[i] = buf.readInt16LE(i * 2);
  return out;
}
function int16ToBuffer(pcm: Int16Array): Buffer {
  const buf = Buffer.allocUnsafe(pcm.length * 2);
  for (let i = 0; i < pcm.length; i++) buf.writeInt16LE(pcm[i] ?? 0, i * 2);
  return buf;
}

interface LanguageSession {
  readonly language: string;
  readonly consumers: Set<string>;
  engine: EngineSession | null;
  pacer: AudioPacer | null;
  sink: TrackSink | null;
  starting: Promise<void> | null;
  connected: boolean;
  muted: boolean;
}

export class LiveService {
  readonly #o: Required<Omit<LiveServiceOptions, 'events'>> & { events: LiveServiceEvents };
  readonly #sessions = new Map<string, LanguageSession>();
  readonly #source = new SourceLanguageState();
  #mic: MicStream | null = null;
  #running = false;

  constructor(options: LiveServiceOptions) {
    this.#o = {
      churchId: options.churchId,
      engine: options.engine,
      transport: options.transport,
      sourceCandidates: options.sourceCandidates,
      frameMs: options.frameMs ?? DEFAULT_FRAME_MS,
      events: options.events ?? {},
    };
  }

  get running(): boolean {
    return this.#running;
  }

  async start(): Promise<void> {
    if (this.#running) return;
    this.#mic = await this.#o.transport.openMic();
    this.#mic.onFrame((pcm) => {
      this.#onMicFrame(pcm);
    });
    this.#running = true;
    // Start any languages that already have consumers waiting.
    for (const session of this.#sessions.values()) {
      if (!session.engine && !session.starting) session.starting = this.#startSession(session);
    }
    await Promise.all([...this.#sessions.values()].map((s) => s.starting).filter((p): p is Promise<void> => p !== null));
    this.#emitState();
  }

  #onMicFrame(pcm: Int16Array): void {
    const buf = int16ToBuffer(pcm);
    for (const session of this.#sessions.values()) {
      session.engine?.sendAudio(buf);
    }
  }

  /** Registers a consumer for a language, starting its engine session if needed. */
  async addConsumer(language: string, consumerId: string, _kind: ConsumerKind): Promise<void> {
    let session = this.#sessions.get(language);
    if (!session) {
      session = { language, consumers: new Set(), engine: null, pacer: null, sink: null, starting: null, connected: false, muted: this.#source.stateFor(language).muted };
      this.#sessions.set(language, session);
    }
    session.consumers.add(consumerId);
    if (this.#running && !session.engine && !session.starting) {
      session.starting = this.#startSession(session);
    }
    await session.starting;
    this.#emitState();
  }

  removeConsumer(language: string, consumerId: string): void {
    const session = this.#sessions.get(language);
    if (!session) return;
    session.consumers.delete(consumerId);
    if (session.consumers.size === 0) {
      void this.#stopSession(session);
      this.#sessions.delete(language);
    }
    this.#emitState();
  }

  async #startSession(session: LanguageSession): Promise<void> {
    const listener = (event: SessionEvent): void => {
      this.#onEngineEvent(session, event);
    };
    const engineSession = await this.#o.engine.openSession({ target: session.language, sourceCandidates: this.#o.sourceCandidates }, listener);
    session.engine = engineSession;
    session.pacer = new AudioPacer({
      sampleRate: engineSession.outputSampleRate,
      onEvent: (e) => {
        this.#onPacing(session, e);
      },
    });
    session.sink = await this.#o.transport.openTrack(session.language, engineSession.outputSampleRate);
    session.starting = null;
  }

  async #stopSession(session: LanguageSession): Promise<void> {
    // Close the track first and synchronously, so a consumer leaving frees it at
    // once; the engine close is awaited last and may settle on a later tick.
    session.sink?.close();
    const engine = session.engine;
    session.engine = null;
    session.pacer = null;
    session.sink = null;
    try {
      await engine?.close();
    } catch {
      /* ignore */
    }
  }

  #onEngineEvent(session: LanguageSession, event: SessionEvent): void {
    switch (event.type) {
      case 'open':
        session.connected = true;
        this.#emitState();
        break;
      case 'audio':
        session.pacer?.push(bufferToInt16(event.pcm));
        break;
      case 'text':
        if (event.final || event.text.trim().length > 0) this.#o.events.onText?.({ language: session.language, text: event.text, final: event.final });
        break;
      case 'source_text':
        this.#o.events.onSourceText?.({ text: event.text, final: event.final });
        break;
      case 'language':
        if (this.#source.setSource(event.code)) this.#recomputeMutes();
        break;
      case 'drop':
        session.connected = false;
        this.#o.events.onNotice?.({ language: session.language, message: `connection dropped: ${event.reason}`, level: 'warn' });
        this.#emitState();
        break;
      case 'reconnect':
        session.connected = true;
        this.#o.events.onNotice?.({ language: session.language, message: 'reconnected', level: 'info' });
        this.#emitState();
        break;
      case 'error':
        this.#o.events.onNotice?.({ language: session.language, message: event.message, level: 'warn' });
        break;
      case 'closed':
        session.connected = false;
        break;
      case 'note':
      case 'usage':
        break;
    }
  }

  #onPacing(session: LanguageSession, e: PacingEvent): void {
    if (e.type === 'jump') {
      this.#o.events.onNotice?.({ language: session.language, message: `jumped to the live edge, dropped ${String(Math.round(e.droppedMs))} ms`, level: 'warn' });
    }
    this.#emitState();
  }

  #recomputeMutes(): void {
    for (const session of this.#sessions.values()) {
      session.muted = this.#source.stateFor(session.language).muted;
    }
    this.#emitState();
  }

  /** Drives one output frame per active, unmuted language. Called on a timer (or by tests). */
  pump(): void {
    for (const session of this.#sessions.values()) {
      if (session.muted || !session.pacer || !session.sink) continue;
      session.sink.writeFrame(session.pacer.pull(this.#o.frameMs));
    }
  }

  snapshot(): ServiceSnapshot {
    const languages: LanguageSnapshot[] = [...this.#sessions.values()].map((s) => ({
      language: s.language,
      consumers: s.consumers.size,
      active: s.engine !== null,
      connected: s.connected,
      muted: s.muted,
      lagMs: Math.round(s.pacer?.backlogMs ?? 0),
      speed: s.pacer?.speed ?? 1,
      droppedMs: Math.round(s.pacer?.totalDroppedMs ?? 0),
    }));
    return { churchId: this.#o.churchId, running: this.#running, source: this.#source.source, languages };
  }

  #emitState(): void {
    this.#o.events.onState?.(this.snapshot());
  }

  async stop(): Promise<void> {
    this.#running = false;
    for (const session of this.#sessions.values()) await this.#stopSession(session);
    this.#sessions.clear();
    this.#mic?.close();
    await this.#o.transport.close();
    this.#emitState();
  }
}
