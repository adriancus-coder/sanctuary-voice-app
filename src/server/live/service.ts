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
import { SpeechOnsetDetector, FirstAudioLatency } from './latency.ts';
import { ParagraphFlow } from './paragraphs.ts';

export type ConsumerKind = 'listener' | 'line-out' | 'worship';
const DEFAULT_FRAME_MS = 20;
/** How often a language's listeners are sent a timing mark while its audio flows. */
const MARK_EVERY_MS = 2000;
/**
 * When the speech is paused, this much silence still goes to the engine, so a
 * sentence cut off by the pause is closed and translated rather than left hanging.
 */
const PAUSE_FLUSH_MS = 1000;

/**
 * The speech pause during songs, as the operator sees it. `song` is true while a
 * song is on the worship app's screen (and for the few seconds after it is
 * cleared); `paused` is true while the microphone is not being translated.
 */
export interface SongPauseView {
  readonly song: boolean;
  readonly paused: boolean;
}
export const NO_SONG_PAUSE: SongPauseView = { song: false, paused: false };

export interface LanguageSnapshot {
  readonly language: string;
  readonly consumers: number;
  readonly active: boolean;
  readonly connected: boolean;
  readonly muted: boolean;
  /** Translated audio queued and not yet sent (ms). */
  readonly lagMs: number;
  /** The engine's own delay, speech → first translated audio (ms); null until measured. */
  readonly latencyMs: number | null;
  readonly speed: number;
  readonly droppedMs: number;
}

export interface ServiceSnapshot {
  readonly churchId: string;
  readonly running: boolean;
  /** When Start was pressed (ms since the epoch); null while stopped. */
  readonly startedAtMs: number | null;
  readonly source: string | null;
  readonly languages: readonly LanguageSnapshot[];
  /** Whether the speech translation is paused for a song. */
  readonly songPause: SongPauseView;
}

export interface LiveServiceEvents {
  /**
   * Translated text as paragraphs. While a paragraph is being spoken, `text` is
   * the whole paragraph so far (`final: false`); when it closes, the same
   * `entry` number arrives once more with the finished text (`final: true`).
   */
  onText?(e: { language: string; text: string; final: boolean; entry: number }): void;
  /** The speaker's own words, in the same paragraph form. */
  onSourceText?(e: { text: string; final: boolean; entry: number }): void;
  onState?(snapshot: ServiceSnapshot): void;
  onNotice?(e: { language?: string; message: string; level: 'info' | 'warn' }): void;
  /** A timing mark: translated audio for this language was handed to the media path at `atMs`. */
  onMark?(e: { language: string; seq: number; atMs: number }): void;
}

export interface LiveServiceOptions {
  readonly churchId: string;
  readonly engine: Engine;
  readonly transport: MediaTransport;
  readonly sourceCandidates: readonly string[];
  readonly frameMs?: number;
  readonly events?: LiveServiceEvents;
  /** Wall clock in ms; injected by tests. */
  readonly now?: () => number;
}

function bufferToInt16(buf: Buffer): Int16Array {
  const out = new Int16Array(Math.floor(buf.length / 2));
  for (let i = 0; i < out.length; i++) out[i] = buf.readInt16LE(i * 2);
  return out;
}
/** Root-mean-square level of a PCM16 frame, 0..1. */
function levelOf(pcm: Int16Array): number {
  if (pcm.length === 0) return 0;
  let sum = 0;
  for (const sample of pcm) sum += (sample / 32768) ** 2;
  return Math.sqrt(sum / pcm.length);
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
  readonly latency: FirstAudioLatency;
  readonly flow: ParagraphFlow;
  markSeq: number;
  msSinceMark: number;
}

const ENTRIES_PER_FLOW = 1_000_000;

export class LiveService {
  readonly #o: Required<Omit<LiveServiceOptions, 'events'>> & { events: LiveServiceEvents };
  readonly #sessions = new Map<string, LanguageSession>();
  readonly #source = new SourceLanguageState();
  readonly #onsets = new SpeechOnsetDetector();
  /** The speaker's words arrive once per language session; one paragraph flow keeps a single copy. */
  readonly #sourceFlow = new ParagraphFlow();
  #mic: MicStream | null = null;
  #running = false;
  /** Each language session numbers its paragraphs in its own range, so a number is never reused within a service. */
  #flowsOpened = 0;
  #startedAtMs: number | null = null;
  #songPause: SongPauseView = NO_SONG_PAUSE;
  /** Silence still to send to the engines after a pause began (ms). */
  #flushLeftMs = 0;

  constructor(options: LiveServiceOptions) {
    this.#o = {
      churchId: options.churchId,
      engine: options.engine,
      transport: options.transport,
      sourceCandidates: options.sourceCandidates,
      frameMs: options.frameMs ?? DEFAULT_FRAME_MS,
      events: options.events ?? {},
      now: options.now ?? Date.now,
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
    this.#startedAtMs = this.#o.now();
    // Start any languages that already have consumers waiting.
    for (const session of this.#sessions.values()) {
      if (!session.engine && !session.starting) session.starting = this.#startSession(session);
    }
    await Promise.all([...this.#sessions.values()].map((s) => s.starting).filter((p): p is Promise<void> => p !== null));
    this.#emitState();
  }

  /**
   * Pauses or resumes the translation of the microphone (during a song). The
   * engine sessions stay open, so resuming is immediate; while paused no audio
   * is sent to them, so nothing is translated and nothing is paid for. What was
   * already translated keeps playing to the end.
   */
  setSongPause(view: SongPauseView): void {
    const was = this.#songPause;
    this.#songPause = view;
    if (view.paused && !was.paused) this.#flushLeftMs = PAUSE_FLUSH_MS;
    if (view.song !== was.song || view.paused !== was.paused) this.#emitState();
  }

  get paused(): boolean {
    return this.#songPause.paused;
  }

  #onMicFrame(pcm: Int16Array): void {
    const frameMs = (pcm.length / 16000) * 1000;
    if (this.#songPause.paused) {
      if (this.#flushLeftMs <= 0) return;
      this.#flushLeftMs -= frameMs;
      const silence = Buffer.alloc(pcm.length * 2);
      for (const session of this.#sessions.values()) session.engine?.sendAudio(silence);
      return;
    }
    // 16 kHz mono in: note when speech begins, for the translation-delay measurement.
    this.#onsets.onFrame(levelOf(pcm), frameMs, this.#o.now());
    const buf = int16ToBuffer(pcm);
    for (const session of this.#sessions.values()) {
      session.engine?.sendAudio(buf);
    }
  }

  /** Registers a consumer for a language, starting its engine session if needed. */
  async addConsumer(language: string, consumerId: string, _kind: ConsumerKind): Promise<void> {
    let session = this.#sessions.get(language);
    if (!session) {
      session = { language, consumers: new Set(), engine: null, pacer: null, sink: null, starting: null, connected: false, muted: this.#source.stateFor(language).muted, latency: new FirstAudioLatency(), flow: new ParagraphFlow((this.#flowsOpened++ * ENTRIES_PER_FLOW) + 1), markSeq: 0, msSinceMark: MARK_EVERY_MS };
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

  #leadSession(): LanguageSession | undefined {
    for (const session of this.#sessions.values()) if (session.engine !== null) return session;
    return undefined;
  }

  #onEngineEvent(session: LanguageSession, event: SessionEvent): void {
    switch (event.type) {
      case 'open':
        session.connected = true;
        this.#emitState();
        break;
      case 'audio':
        session.latency.onOutput(this.#o.now(), this.#onsets.onset);
        session.pacer?.push(bufferToInt16(event.pcm));
        break;
      case 'text':
        for (const p of event.final ? session.flow.onTurnEnd(event.text) : session.flow.onFragment(event.text)) {
          this.#o.events.onText?.({ language: session.language, ...p });
        }
        break;
      case 'source_text':
        // Every session transcribes the same speaker; only the first live one is listened to.
        if (this.#leadSession() !== session) break;
        for (const p of event.final ? this.#sourceFlow.onTurnEnd(event.text) : this.#sourceFlow.onFragment(event.text)) {
          this.#o.events.onSourceText?.(p);
        }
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
      // Every couple of seconds, tell this language's listeners when audio left here.
      session.msSinceMark += this.#o.frameMs;
      if (session.msSinceMark >= MARK_EVERY_MS) {
        session.msSinceMark = 0;
        session.markSeq += 1;
        this.#o.events.onMark?.({ language: session.language, seq: session.markSeq, atMs: this.#o.now() });
      }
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
      latencyMs: s.latency.valueMs,
      speed: s.pacer?.speed ?? 1,
      droppedMs: Math.round(s.pacer?.totalDroppedMs ?? 0),
    }));
    return { churchId: this.#o.churchId, running: this.#running, startedAtMs: this.#startedAtMs, source: this.#source.source, languages, songPause: this.#songPause };
  }

  #emitState(): void {
    this.#o.events.onState?.(this.snapshot());
  }

  async stop(): Promise<void> {
    this.#running = false;
    this.#startedAtMs = null;
    for (const session of this.#sessions.values()) await this.#stopSession(session);
    this.#sessions.clear();
    this.#mic?.close();
    await this.#o.transport.close();
    this.#emitState();
  }
}
