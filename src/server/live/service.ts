/**
 * The live translation service for one church.
 *
 * It ties together the engine (one session per target language, never
 * more, behind the reused engine interface), the media transport (operator mic in, one translated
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
import type { Engine, EngineSession, SessionEvent, SessionOptions } from '../../engine-test/types.ts';
import { AudioPacer, type PacingEvent } from './pacing.ts';
import { PacedOutbox } from './paced-outbox.ts';
import { SourceLanguageState } from './language.ts';
import type { MediaTransport, MicStream, OriginalRelay, TrackSink } from './transport.ts';
import { SpeechOnsetDetector, FirstAudioLatency } from './latency.ts';
import { ParagraphFlow } from './paragraphs.ts';
import { CLOSE_AFTER_SILENCE_MS, LevelStats, REOPEN_HOLD_MS, SendGate, SilenceGate, type OutputTurns, type SilenceOptions } from './silence.ts';
import { DEFAULT_SILENCE_MODE, type SilenceMode } from '../../lib/silence-saving.ts';
import { cleanDetail, closeCodeOf, engineErrorCode, type LiveEventInput } from './event-log.ts';

export type ConsumerKind = 'listener' | 'line-out' | 'worship';
const DEFAULT_FRAME_MS = 20;
/** How often a language's listeners are sent a timing mark while its audio flows. */
const MARK_EVERY_MS = 2000;
/**
 * When a language's engine session or track fails to open, it is tried again
 * after these waits, the last one repeating for as long as the language has
 * consumers. A hiccup towards Google at the moment the first listener arrives
 * must not leave that language silent for the rest of the service.
 */
export const DEFAULT_START_RETRY_MS: readonly number[] = [2_000, 5_000, 15_000, 30_000];

/**
 * How long a language keeps translating after its last consumer left. A phone
 * on the church Wi-Fi that drops for a few seconds comes back to a language
 * that is still running, instead of closing the engine session and opening a
 * new one (up to 30 s, with the context lost).
 */
export const DEFAULT_LINGER_MS = 45_000;

/**
 * At most this many engine sessions run for one church at a time. Each one is
 * billed by the hour and costs the server CPU. A stream is one language, so more
 * than 16 only comes from a fault or from abuse. LIVE_MAX_SESSIONS overrides it per server.
 * A stream over the cap is not refused: it waits (shown to the team and its
 * listeners) and starts as soon as another one stops.
 */
export const DEFAULT_MAX_SESSIONS = 16;

/** Runs `fn` once after `ms`; returns a function that cancels it. */
export type Scheduler = (fn: () => void, ms: number) => () => void;

const timeoutScheduler: Scheduler = (fn, ms) => {
  const timer = setTimeout(fn, ms);
  timer.unref();
  return () => {
    clearTimeout(timer);
  };
};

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
  /** The voice the team chose for this language; null = the speaker's own voice. */
  readonly voice: string | null;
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
  /**
   * Failed attempts to open this language since it last ran; 0 while it runs or
   * is starting for the first time. Above 0 with `active` false, the language
   * is not translating and is being retried by itself.
   */
  readonly startFailures: number;
  /**
   * The engine has been failing to reconnect for a while (it keeps trying).
   * The team sees this as a problem, not as an ordinary short reconnect.
   */
  readonly reconnectFailing: boolean;
  /** Waiting for a free place: the church already runs the most streams allowed. */
  readonly capped: boolean;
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
  /**
   * The operator's own sound (the mixer's music and singing) is in the room as
   * its own track right now: only while a song is on and the church allows it.
   */
  readonly songOriginal: boolean;
  /**
   * GEMINI-SAVE: Google refused over billing (the credit is spent). Nothing is
   * tried again until the team presses Restart; listeners are told that the
   * translation is paused.
   */
  readonly halted: boolean;
  /**
   * GEMINI-SAVE: nobody has spoken for a long while, so the engine sessions are
   * closed; they open again by themselves at the next word.
   */
  readonly waitingForVoice: boolean;
}

/**
 * LIVE-STATUS: one stream (one per language) as the operator's status
 * card shows it. Not part of the snapshot every phone gets.
 */
/** `waiting`: closed because nobody speaks; opens by itself when somebody does. */
export type StreamState = 'starting' | 'running' | 'reconnecting' | 'waiting' | 'stopped' | 'error';
export interface StreamDiagnostics {
  /** The language: a language never has more than one stream. */
  readonly key: string;
  readonly language: string;
  readonly voice: string | null;
  readonly consumers: number;
  readonly state: StreamState;
  /** Why it is not running, when it is not: a code (engineErrorCode, `capped`) and a short detail. */
  readonly problem: { readonly code: string; readonly detail: string | null; readonly atMs: number } | null;
  /** Speech → first translated audio (ms); null until measured. */
  readonly latencyMs: number | null;
  /** Since the last translated audio came from the engine (ms); null if none yet. */
  readonly lastOutputAgoMs: number | null;
  /** Translated audio queued and not yet sent (ms). */
  readonly lagMs: number;
  /** Times the engine reconnected since this stream started. */
  readonly reconnects: number;
  /** The speaker speaks this language: its audio is muted. */
  readonly muted: boolean;
}

export interface LiveServiceEvents {
  /** LIVE-STATUS: something for the event log (live/event-log.ts). */
  onEvent?(e: LiveEventInput): void;
  /**
   * Translated text as paragraphs. While a paragraph is being spoken, `text` is
   * the whole paragraph so far (`final: false`); when it closes, the same
   * `entry` number arrives once more with the finished text (`final: true`).
   */
  onText?(e: { language: string; text: string; final: boolean; entry: number }): void;
  /** The speaker's own words, in the same paragraph form. */
  onSourceText?(e: { text: string; final: boolean; entry: number }): void;
  onState?(snapshot: ServiceSnapshot): void;
  /** GEMINI-SAVE: this much audio was sent to a language's open engine session: what is paid for. */
  onAudioSent?(e: { language: string; ms: number }): void;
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
  /** Waits between attempts to open a language that failed to start (the last one repeats). */
  readonly startRetryMs?: readonly number[];
  /** How long a language keeps running after its last consumer left; 0 stops it at once. */
  readonly lingerMs?: number;
  /** The most language sessions this service runs at once. */
  readonly maxSessions?: number;
  /** Schedules retries and lingering stops; injected by tests. */
  readonly schedule?: Scheduler;
  /** The silence filter (silence.ts): threshold and hold; `holdMs: 0` turns it off. */
  readonly silence?: SilenceOptions;
  /** SILENCE-GENTLE: the church's "Economie la liniște"; changeable while running (`setSilenceMode`). */
  readonly silenceMode?: SilenceMode;
  /**
   * The engine instructions for a target language (religious context and the
   * church's glossary). Read each time a language's engine session is opened,
   * so a glossary edit reaches a language when it next starts or restarts.
   */
  readonly instructionsFor?: (language: string) => string | undefined;
  /** The voice the team chose for a language (null = the speaker's own), read like the instructions. */
  readonly voiceFor?: (language: string) => string | null;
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
  /** The voice the engine was last opened in. */
  voice: string | null;
  /** The language: names the track and keys this session. */
  readonly key: string;
  readonly consumers: Set<string>;
  engine: EngineSession | null;
  pacer: AudioPacer | null;
  sink: TrackSink | null;
  starting: Promise<void> | null;
  connected: boolean;
  muted: boolean;
  latency: FirstAudioLatency;
  /** A team-asked engine restart is in flight. */
  restarting: boolean;
  pacerRate: number | null;
  readonly flow: ParagraphFlow;
  markSeq: number;
  msSinceMark: number;
  /**
   * Bumped whenever the engine is replaced or the session is stopped or
   * dropped. A start still in flight from an earlier generation closes what it
   * opened instead of attaching it, and events from an engine of an earlier
   * generation are ignored.
   */
  generation: number;
  /** Failed attempts to open since the language last ran. */
  startFailures: number;
  reconnectFailing: boolean;
  /** Over the cap: has consumers but is not started until another stream stops. */
  capped: boolean;
  /** The silence filter's turns for this stream's translated audio and its text. */
  audioTurns: OutputTurns;
  textTurns: OutputTurns;
  /** Audio waiting for its turn: what was held back is sent at the pace it was spoken (SILENCE-GENTLE). */
  readonly outbox: PacedOutbox;
  /** The engine opens again after a long silence: the speech of the last moments is kept in the outbox for it. */
  holding: boolean;
  /** Cancels the scheduled retry, if one is waiting. */
  cancelRetry: (() => void) | null;
  /** Cancels the stop scheduled after the last consumer left, if one is waiting. */
  cancelLinger: (() => void) | null;
  /** LIVE-STATUS: when translated audio last came from the engine. */
  lastOutputAtMs: number | null;
  /** LIVE-STATUS: the last problem, cleared when the engine runs again. */
  problem: { code: string; detail: string | null; atMs: number } | null;
  /** LIVE-STATUS: when the engine connection dropped, and its code (for "reconnected in N s"). */
  dropAtMs: number | null;
  dropCode: string | null;
  reconnects: number;
}

const ENTRIES_PER_FLOW = 1_000_000;

export class LiveService {
  readonly #o: Required<Omit<LiveServiceOptions, 'events' | 'silence' | 'silenceMode' | 'sourceCandidates'>> & { events: LiveServiceEvents };
  /** The languages the speaker is expected to use (the church's setting); changeable while running. */
  #sourceCandidates: readonly string[];
  #silence: SilenceGate;
  readonly #silenceOptions: SilenceOptions;
  #sourceTurns: OutputTurns;
  /** Holds the microphone back during a long quiet (GEMINI-SAVE). */
  readonly #gate: SendGate;
  #silenceMode: SilenceMode;
  readonly #levels = new LevelStats();
  readonly #sessions = new Map<string, LanguageSession>();
  readonly #source: SourceLanguageState;
  readonly #onsets = new SpeechOnsetDetector();
  /** The speaker's words arrive once per language session; one paragraph flow keeps a single copy. */
  readonly #sourceFlow = new ParagraphFlow();
  #mic: MicStream | null = null;
  #running = false;
  /** Each language session numbers its paragraphs in its own range, so a number is never reused within a service. */
  #flowsOpened = 0;
  #startedAtMs: number | null = null;
  #songPause: SongPauseView = NO_SONG_PAUSE;
  /** Whether the original sound at songs is wanted now (a song is on, the church allows it). */
  #originalWanted = false;
  /** The original sound being relayed, once its track is in the room. */
  #original: OriginalRelay | null = null;
  #originalOpening: Promise<void> | null = null;
  /** Google refused over billing: no engine is opened until the team restarts (see `#halt`). */
  #halted = false;
  /** Nobody has spoken for CLOSE_AFTER_SILENCE_MS: no engine is open until somebody does. */
  #asleep = false;
  /** When a song was last on; its minutes are not silence. */
  #songAt = 0;
  /** Silence still to send to the engines after a pause began (ms). */
  #flushLeftMs = 0;

  constructor(options: LiveServiceOptions) {
    this.#o = {
      churchId: options.churchId,
      engine: options.engine,
      transport: options.transport,
      frameMs: options.frameMs ?? DEFAULT_FRAME_MS,
      events: options.events ?? {},
      now: options.now ?? Date.now,
      startRetryMs: options.startRetryMs ?? DEFAULT_START_RETRY_MS,
      lingerMs: options.lingerMs ?? DEFAULT_LINGER_MS,
      maxSessions: options.maxSessions ?? DEFAULT_MAX_SESSIONS,
      schedule: options.schedule ?? timeoutScheduler,
      instructionsFor: options.instructionsFor ?? (() => undefined),
      voiceFor: options.voiceFor ?? (() => null),
    };
    this.#sourceCandidates = options.sourceCandidates;
    this.#source = new SourceLanguageState({ expected: options.sourceCandidates });
    this.#silenceOptions = options.silence ?? {};
    this.#silence = new SilenceGate(this.#silenceOptions, this.#o.now());
    this.#sourceTurns = this.#silence.turns();
    this.#silenceMode = options.silenceMode ?? DEFAULT_SILENCE_MODE;
    this.#gate = new SendGate(this.#silenceMode);
  }

  /**
   * The church changed the speaker's languages. Engines opened from now on get
   * them, and the same-language mute follows them (see SourceLanguageState).
   */
  setSourceLanguages(codes: readonly string[]): void {
    this.#sourceCandidates = codes;
    if (this.#source.setExpected(codes)) this.#recomputeMutes();
  }

  get sourceLanguages(): readonly string[] {
    return this.#sourceCandidates;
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
    // Started in the middle of a song the church sends the original of.
    if (this.#originalWanted) this.#openOriginal();
    // Nothing is judged as silence in the first moments of a service.
    this.#silence = new SilenceGate(this.#silenceOptions, this.#startedAtMs);
    this.#sourceTurns = this.#silence.turns();
    for (const session of this.#sessions.values()) {
      session.audioTurns = this.#silence.turns();
      session.textTurns = this.#silence.turns();
    }
    // Start any languages that already have consumers waiting.
    for (const session of this.#sessions.values()) this.#beginStart(session);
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
    if (view.paused && !was.paused) {
      this.#flushLeftMs = PAUSE_FLUSH_MS;
      // What was held before the song is not said again after it.
      this.#gate.clear();
    }
    // Back from a song: the minutes of the song are not a silence to filter.
    if (!view.paused && was.paused) this.#silence.markVoice(this.#o.now());
    if (view.song !== was.song || view.paused !== was.paused) this.#emitState();
  }

  get paused(): boolean {
    return this.#songPause.paused;
  }

  /**
   * Puts the operator's own sound in the room as its own track while a song is
   * on (on), and takes it out the moment the song ends (off). Outside a song the
   * track does not exist, so no listener can hear it then.
   */
  setSongOriginal(on: boolean): void {
    this.#originalWanted = on;
    if (on) {
      this.#openOriginal();
      return;
    }
    const relay = this.#original;
    this.#original = null;
    if (relay) {
      relay.close();
      this.#emitState();
    }
  }

  #openOriginal(): void {
    if (!this.#running || this.#original !== null || this.#originalOpening !== null) return;
    let failed = false;
    const opening = this.#o.transport
      .openOriginal()
      .then((relay) => {
        if (!this.#originalWanted || !this.#running) {
          relay.close();
          return;
        }
        this.#original = relay;
        this.#emitState();
      })
      .catch((err: unknown) => {
        // Tried again with the next section on screen; the song voice plays without it meanwhile.
        failed = true;
        this.#o.events.onNotice?.({ level: 'warn', message: `original sound at songs could not be sent: ${errorText(err)}` });
      })
      .finally(() => {
        this.#originalOpening = null;
        // The song ended and another began while it opened: follow what is wanted now.
        if (!failed && this.#originalWanted && this.#original === null && this.#running) this.#openOriginal();
      });
    this.#originalOpening = opening;
  }

  #onMicFrame(pcm: Int16Array): void {
    const frameMs = (pcm.length / 16000) * 1000;
    if (this.#songPause.paused) {
      if (this.#flushLeftMs <= 0) return;
      this.#flushLeftMs -= frameMs;
      const silence = Buffer.alloc(pcm.length * 2);
      for (const session of this.#sessions.values()) this.#deliver(session, silence, frameMs, this.#o.now());
      return;
    }
    // 16 kHz mono in: note when speech begins, for the translation-delay measurement,
    // and when voice was last heard, for the silence filter.
    const level = levelOf(pcm);
    const now = this.#o.now();
    this.#onsets.onFrame(level, frameMs, now);
    this.#silence.onLevel(level, now);
    const minute = this.#levels.onLevel(level, frameMs);
    if (minute) {
      // In the server log: what the threshold is set from on a real system.
      this.#o.events.onNotice?.({ message: `microphone level over the last minute: quietest second ${String(minute.quietestDb)} dBFS, loudest ${String(minute.loudestDb)} dBFS`, level: 'info' });
    }
    if (this.#asleep && this.#silence.isVoice(level)) this.#wake();
    const { frames, change } = this.#gate.pass(pcm, frameMs, this.#silence.quietForMs(now), now);
    if (change) {
      const { open, quietMs, bufferMs } = change;
      this.#event({ kind: 'silence_gate', code: open ? 'open' : 'closed', ms: quietMs, detail: `quiet=${String(Math.round(quietMs / 1000))}s buffer=${String(Math.round(bufferMs))}ms` });
    }
    // The gate opened: the kept audio goes out at the pace it was heard, and what follows waits behind it.
    if (frames.length > 1) {
      for (const session of this.#sessions.values()) {
        if (session.engine === null && !session.holding) continue;
        for (const frame of frames) session.outbox.push(int16ToBuffer(frame), (frame.length / 16000) * 1000);
        if (session.engine) session.outbox.pace(now);
      }
      return;
    }
    for (const frame of frames) {
      const buf = int16ToBuffer(frame);
      for (const session of this.#sessions.values()) this.#deliver(session, buf, frameMs, now);
    }
  }

  /** One live frame for a language: sent at once, or behind what still waits. */
  #deliver(session: LanguageSession, buf: Buffer, ms: number, now: number): void {
    if (session.engine === null) {
      if (!session.holding) return;
      session.outbox.push(buf, ms);
      session.outbox.trim(REOPEN_HOLD_MS);
    } else if (session.outbox.empty) {
      this.#send(session, session.engine, buf, ms);
    } else {
      session.outbox.push(buf, ms);
      this.#drain(session, now);
    }
  }

  /** Sends what is due of the audio that waits. Called with every frame and on the pump's clock. */
  #drain(session: LanguageSession, now: number): void {
    if (session.engine === null || session.outbox.empty) return;
    for (const { buf, ms } of session.outbox.due(now)) this.#send(session, session.engine, buf, ms);
  }

  /** The owner changed "Economie la liniște": followed at once. Without saving, nothing stays closed for silence. */
  setSilenceMode(mode: SilenceMode): void {
    this.#silenceMode = mode;
    this.#gate.setMode(mode);
    if (mode === 'off') this.#stayAwake();
  }

  /** Whether the microphone is being sent right now, as far as silence goes. */
  get silenceGateOpen(): boolean {
    return this.#gate.open && !this.#asleep;
  }

  /** Sends audio to a language's engine and counts it. While the engine reconnects nothing reaches Google, so nothing is counted. */
  #send(session: LanguageSession, engine: EngineSession, buf: Buffer, ms: number): void {
    engine.sendAudio(buf);
    if (session.connected) this.#o.events.onAudioSent?.({ language: session.language, ms });
  }

  /**
   * GEMINI-SAVE: closes the engine sessions once nobody has spoken for
   * CLOSE_AFTER_SILENCE_MS. A song on screen, and the time it was on, is no
   * silence. The languages keep their listeners, tracks and places.
   */
  #closeIfSilent(now: number): void {
    if (this.#songPause.song || this.#songPause.paused) this.#songAt = now;
    if (this.#asleep || !this.#running || this.#silenceMode === 'off') return;
    if (now - Math.max(this.#silence.lastVoiceAt, this.#songAt) < CLOSE_AFTER_SILENCE_MS) return;
    this.#asleep = true;
    let closed = 0;
    for (const s of this.#sessions.values()) {
      if (s.engine !== null) closed++;
      this.#closeEngine(s);
      s.pacer = null;
      s.startFailures = 0;
      if (!s.capped && !this.#halted) s.problem = null;
    }
    this.#event({ kind: 'silence_close', ms: CLOSE_AFTER_SILENCE_MS, detail: `sessions=${String(closed)}` });
    this.#emitState();
  }

  /** Somebody speaks again: every language people listen to opens again, and nothing said meanwhile is lost. */
  #wake(): void {
    this.#asleep = false;
    let opened = 0;
    for (const s of this.#sessions.values()) {
      this.#beginStart(s);
      if (s.starting === null) continue;
      s.holding = true;
      opened++;
    }
    this.#event({ kind: 'silence_reopen', detail: `sessions=${String(opened)}` });
    this.#emitState();
  }

  /** Registers a consumer for a language, starting its engine session if needed. Everyone on a language shares its one session. */
  async addConsumer(language: string, consumerId: string, _kind: ConsumerKind): Promise<void> {
    const key = language;
    let session = this.#sessions.get(key);
    if (!session) {
      // A stream kept only for its grace period gives its place to one that has listeners now.
      if (this.#admittedCount() >= this.#o.maxSessions) {
        const idle = [...this.#sessions.values()].find((s) => !s.capped && s.consumers.size === 0);
        if (idle) this.#drop(idle);
      }
      const capped = this.#admittedCount() >= this.#o.maxSessions;
      if (capped) {
        this.#o.events.onNotice?.({ language, message: `waiting: already ${String(this.#o.maxSessions)} translation streams running, the most allowed; starts when one stops`, level: 'warn' });
      }
      session = { language, voice: this.#o.voiceFor(language), key, consumers: new Set(), engine: null, pacer: null, sink: null, starting: null, connected: false, muted: this.#source.stateFor(language).muted, latency: new FirstAudioLatency(), restarting: false, pacerRate: null, generation: 0, flow: new ParagraphFlow((this.#flowsOpened++ * ENTRIES_PER_FLOW) + 1), markSeq: 0, msSinceMark: MARK_EVERY_MS, startFailures: 0, reconnectFailing: false, capped, outbox: new PacedOutbox(), holding: false, cancelRetry: null, cancelLinger: null, audioTurns: this.#silence.turns(), textTurns: this.#silence.turns(), lastOutputAtMs: null, problem: capped ? { code: 'capped', detail: null, atMs: this.#o.now() } : null, dropAtMs: null, dropCode: null, reconnects: 0 };
      this.#sessions.set(key, session);
      this.#event({ kind: 'lang_start', lang: key, detail: `consumers=1${capped ? ' capped' : ''}` });
      if (capped) this.#event({ kind: 'stream_capped', lang: key, code: 'capped', detail: `max ${String(this.#o.maxSessions)} streams` });
    }
    session.consumers.add(consumerId);
    // Back within the grace period: the language never stopped.
    session.cancelLinger?.();
    session.cancelLinger = null;
    this.#beginStart(session);
    // Never rejects: a failed start is retried by itself and shown in the state.
    await session.starting;
    this.#emitState();
  }

  removeConsumer(language: string, consumerId: string): void {
    const session = this.#sessions.get(language);
    if (!session) return;
    session.consumers.delete(consumerId);
    if (session.consumers.size === 0) {
      if (this.#o.lingerMs > 0 && this.#running) {
        // Keep it running a little while: the consumer may only have dropped off the Wi-Fi.
        session.cancelLinger ??= this.#o.schedule(() => {
          session.cancelLinger = null;
          if (this.#sessions.get(session.key) === session && session.consumers.size === 0) this.#drop(session);
        }, this.#o.lingerMs);
      } else {
        this.#drop(session);
      }
    }
    this.#emitState();
  }

  /** A listener for one engine session: once the engine is replaced, its late events are dropped. */
  #engineListener(session: LanguageSession): (event: SessionEvent) => void {
    const generation = session.generation;
    return (event) => {
      if (session.generation === generation) this.#onEngineEvent(session, event);
    };
  }

  /** Stops a language nobody consumes any more and forgets it. */
  #drop(session: LanguageSession): void {
    // Dropped while its start may still be in flight: that start sees the new
    // generation and closes whatever it opens.
    this.#sessions.delete(session.key);
    this.#event({ kind: 'lang_stop', lang: session.key, detail: 'no consumers' });
    void this.#stopSession(session);
    this.#admitWaiting();
    this.#emitState();
  }

  /** Streams that hold a place under the cap (running, starting or retrying). */
  #admittedCount(): number {
    let n = 0;
    for (const s of this.#sessions.values()) if (!s.capped) n++;
    return n;
  }

  /** A place freed up: start the streams waiting over the cap, oldest first. */
  #admitWaiting(): void {
    for (const s of this.#sessions.values()) {
      if (!s.capped) continue;
      if (this.#admittedCount() >= this.#o.maxSessions) return;
      s.capped = false;
      s.problem = null;
      this.#beginStart(s);
    }
  }

  /** Starts the language's engine session and track, unless one is running, starting or waiting to retry. */
  #beginStart(session: LanguageSession): void {
    if (this.#halted) {
      if (session.engine === null) session.problem ??= { code: 'credits', detail: null, atMs: this.#o.now() };
      return;
    }
    if (!this.#running || this.#asleep || session.capped || session.engine || session.starting || session.cancelRetry || session.consumers.size === 0) return;
    const run = this.#startSession(session);
    session.starting = run;
    // Cleared once settled (and only if no later start replaced it), so a failed start never looks in flight.
    void run.finally(() => {
      if (session.starting === run) session.starting = null;
    });
  }

  /** Whether a start of this generation still belongs to a live session. */
  #isCurrent(session: LanguageSession, generation: number): boolean {
    return this.#running && session.generation === generation && this.#sessions.get(session.key) === session;
  }

  /**
   * Opens the engine session and the track for a language. Never rejects:
   *   - if the last consumer left (or the service stopped) while it was opening,
   *     whatever was opened is closed at once and nothing is attached;
   *   - if opening fails or times out, whatever was opened is closed, the team
   *     is told, and another attempt is scheduled with a growing wait.
   */
  async #startSession(session: LanguageSession): Promise<void> {
    const generation = session.generation;
    let engineSession: EngineSession | null = null;
    let sink: TrackSink | null = null;
    try {
      engineSession = await this.#o.engine.openSession(this.#sessionOptions(session), this.#engineListener(session));
      if (!this.#isCurrent(session, generation)) return;
      // A track kept from a failed restart is reused when it fits; otherwise a
      // new one is opened and the old one closed, so no publication is left behind.
      const keep = session.sink !== null && session.pacerRate === engineSession.outputSampleRate;
      if (!keep) {
        sink = await this.#openTrack(session.key, engineSession.outputSampleRate);
        if (!this.#isCurrent(session, generation)) return;
        session.sink?.close();
        session.sink = sink;
      }
      session.engine = engineSession;
      session.pacer = this.#newPacer(session, engineSession.outputSampleRate);
      if (session.holding) {
        session.holding = false;
        session.outbox.pace(this.#o.now());
        // Said before the engine was there: it would measure the opening, not the translation.
        session.latency.skipOnsetsUpTo(this.#onsets.onset?.seq ?? 0);
      }
      session.startFailures = 0;
      session.reconnectFailing = false;
      session.problem = null;
      engineSession = null;
      sink = null;
      this.#event({ kind: 'engine_open', lang: session.key });
    } catch (err) {
      if (this.#isCurrent(session, generation)) {
        session.startFailures += 1;
        const message = errorText(err);
        const code = engineErrorCode(message, closeCodeOf(message));
        session.problem = { code, detail: message, atMs: this.#o.now() };
        this.#event({ kind: 'engine_start_failed', lang: session.key, code, detail: `attempt ${String(session.startFailures)}: ${message}` });
        this.#o.events.onNotice?.({ language: session.language, message: `could not start (attempt ${String(session.startFailures)}): ${errorText(err)}`, level: 'warn' });
        if (code === 'credits') this.#halt(session.key, message);
        else this.#scheduleRetry(session, generation);
      }
    } finally {
      // Anything opened but not attached (cancelled or failed half-way) is closed here.
      sink?.close();
      if (engineSession) await closeQuietly(engineSession);
      if (this.#isCurrent(session, generation)) this.#emitState();
    }
  }

  /** Opens the translated track; a failure says it was LiveKit's, so the card does not blame Google. */
  async #openTrack(key: string, sampleRate: number): Promise<TrackSink> {
    try {
      return await this.#o.transport.openTrack(key, sampleRate);
    } catch (err) {
      throw new Error(`LiveKit: ${errorText(err)}`, { cause: err });
    }
  }

  /**
   * GEMINI-SAVE: Google refused over billing. Every further attempt would be
   * refused too, so all waiting retries are dropped and none is made until the
   * team presses Restart (`resume`). A language whose session is still open
   * goes on for as long as Google lets it.
   */
  #halt(key: string, reason: string): void {
    if (this.#halted) return;
    this.#halted = true;
    for (const s of this.#sessions.values()) {
      s.cancelRetry?.();
      s.cancelRetry = null;
      // Stale by the time somebody restarts.
      if (s.holding) s.outbox.clear();
      s.holding = false;
    }
    this.#o.events.onNotice?.({ message: `Google refused over billing, not trying again until the team restarts: ${reason}`, level: 'warn' });
    this.#event({ kind: 'credits_out', lang: key, code: 'credits', detail: reason });
  }

  /** Whether the engines are stopped because Google's credit is spent. */
  get halted(): boolean {
    return this.#halted;
  }

  /**
   * The team pressed Restart (after topping up Google's credit): every language
   * people wait for is opened again, once. False when Google still refuses.
   */
  async resume(): Promise<boolean> {
    if (!this.#running) return false;
    this.#halted = false;
    this.#stayAwake();
    for (const s of this.#sessions.values()) {
      s.cancelRetry?.();
      s.cancelRetry = null;
      if (s.engine === null && !s.capped) s.startFailures = 0;
      this.#beginStart(s);
    }
    this.#emitState();
    await Promise.all([...this.#sessions.values()].map((s) => s.starting).filter((p): p is Promise<void> => p !== null));
    this.#emitState();
    return !this.halted;
  }

  /** The team restarts something during a long silence: that counts as somebody being there. */
  #stayAwake(): void {
    if (!this.#asleep) return;
    this.#silence.markVoice(this.#o.now());
    this.#wake();
  }

  /** Closes a session's engine without letting go of the language: its listeners, its track and its place stay. */
  #closeEngine(session: LanguageSession): void {
    session.generation += 1; // a start in flight closes what it opens; late events are ignored
    session.outbox.clear();
    session.holding = false;
    session.cancelRetry?.();
    session.cancelRetry = null;
    session.starting = null;
    const wasLead = this.#leadSession() === session;
    const engine = session.engine;
    session.engine = null;
    session.connected = false;
    session.reconnectFailing = false;
    this.#closeParagraphs(session, wasLead);
    if (engine) void closeQuietly(engine);
  }

  /** Words an engine had not closed stay as their own paragraph once it is replaced or closed. */
  #closeParagraphs(session: LanguageSession, wasLead: boolean): void {
    for (const p of session.flow.flush()) this.#o.events.onText?.({ language: session.language, ...p });
    if (wasLead) for (const p of this.#sourceFlow.flush()) this.#o.events.onSourceText?.(p);
  }

  #scheduleRetry(session: LanguageSession, generation: number): void {
    const waits = this.#o.startRetryMs;
    const wait = waits[Math.min(session.startFailures, waits.length) - 1] ?? 30_000;
    session.cancelRetry = this.#o.schedule(() => {
      session.cancelRetry = null;
      if (!this.#isCurrent(session, generation)) return;
      this.#beginStart(session);
      this.#emitState();
    }, wait);
  }

  async #stopSession(session: LanguageSession): Promise<void> {
    // A start in flight or a retry waiting must not bring this session back.
    session.generation += 1;
    session.cancelRetry?.();
    session.cancelRetry = null;
    session.cancelLinger?.();
    session.cancelLinger = null;
    session.starting = null;
    session.reconnectFailing = false;
    // Close the track first and synchronously, so a consumer leaving frees it at
    // once; the engine close is awaited last and may settle on a later tick.
    session.sink?.close();
    const engine = session.engine;
    session.engine = null;
    session.pacer = null;
    session.sink = null;
    session.connected = false;
    if (engine) await closeQuietly(engine);
  }

  /**
   * The team asked to fix this language's delay: drop the queued translated
   * audio and play from the live edge. Returns the ms dropped; null when the
   * language has no running session.
   */
  jumpToLive(language: string): number | null {
    const session = this.#sessions.get(language);
    if (!session?.pacer) return null;
    const dropped = session.pacer.jumpToLive();
    this.#emitState();
    return dropped;
  }

  /** What the engine is opened with for a language session. */
  #sessionOptions(session: LanguageSession): SessionOptions {
    const instructions = this.#o.instructionsFor(session.language);
    session.voice = this.#o.voiceFor(session.language);
    return {
      target: session.language,
      sourceCandidates: this.#sourceCandidates,
      ...(session.voice !== null ? { voice: session.voice } : {}),
      ...(instructions !== undefined && instructions !== '' ? { instructions } : {}),
    };
  }

  /**
   * The team chose another voice for a language: a running session is replaced
   * by one in that voice (the old one is closed first, so there is never a
   * second one). A language that is not running just starts in it next time.
   */
  async applyVoice(language: string): Promise<void> {
    const session = this.#sessions.get(language);
    if (!session) return;
    // Opening right now, perhaps in the voice before this one.
    while (session.starting) await session.starting;
    if (this.#sessions.get(language) !== session) return;
    if (session.engine === null) session.voice = this.#o.voiceFor(language);
    else if (session.voice !== this.#o.voiceFor(language)) await this.restartLanguage(language);
    this.#emitState();
  }

  /**
   * The team asked to restart this language's translation: a fresh engine
   * session (the slow one is closed), an empty queue, and a fresh delay
   * measurement. Listeners stay connected to the same track throughout and
   * hear a moment of silence. Also brings back a language whose engine failed
   * to open. While it runs it is the session's one start in flight, so a
   * listener joining meanwhile waits for it instead of opening a second engine.
   * Returns false when there is nothing to restart or the new engine failed.
   */
  async restartLanguage(language: string): Promise<boolean> {
    const session = this.#sessions.get(language);
    if (!session || !this.#running || session.starting || session.capped) return false;
    // Stopped over Google's credit, or closed for silence: this is the team's Restart, for every language.
    if (this.#halted || this.#asleep) {
      await this.resume();
      return session.engine !== null;
    }
    const work = this.#restart(session);
    session.starting = work.then(
      () => undefined,
      () => undefined,
    );
    return work;
  }

  async #restart(session: LanguageSession): Promise<boolean> {
    session.restarting = true;
    const wasLead = this.#leadSession() === session;
    const old = session.engine;
    session.engine = null;
    const generation = ++session.generation; // the old engine's late events (a reconnect in flight) are ignored from here
    session.pacer?.jumpToLive(); // the old queue is part of the delay being fixed
    session.outbox.clear(); // and so is speech still waiting to be sent
    session.connected = false;
    this.#closeParagraphs(session, wasLead);
    this.#emitState();
    try {
      await old?.close();
    } catch {
      /* ignore */
    }
    try {
      const engineSession = await this.#o.engine.openSession(this.#sessionOptions(session), this.#engineListener(session));
      // The last consumer may have left, or the engine been closed again, while the new session was opening.
      if (!this.#isCurrent(session, generation)) {
        await engineSession.close().catch(() => undefined);
        return false;
      }
      // No track yet (the first start failed before opening one), or a new sample rate: open one.
      if (!session.sink || engineSession.outputSampleRate !== (session.pacerRate ?? engineSession.outputSampleRate)) {
        let track;
        try {
          track = await this.#openTrack(session.key, engineSession.outputSampleRate);
        } catch (err) {
          await engineSession.close().catch(() => undefined);
          throw err;
        }
        // The same while the track was opening.
        if (!this.#isCurrent(session, generation)) {
          track.close();
          await engineSession.close().catch(() => undefined);
          return false;
        }
        session.sink?.close();
        session.sink = track;
      }
      session.engine = engineSession;
      session.pacer = this.#newPacer(session, engineSession.outputSampleRate);
      session.startFailures = 0;
      session.reconnectFailing = false;
      session.cancelRetry?.();
      session.cancelRetry = null;
      // Measured afresh, from speech that starts after the new engine is in place:
      // an onset the old engine already heard would count the restart itself.
      session.latency = new FirstAudioLatency();
      session.latency.skipOnsetsUpTo(this.#onsets.onset?.seq ?? 0);
      session.problem = null;
      this.#o.events.onNotice?.({ language: session.language, message: 'translation restarted by the team', level: 'info' });
      this.#event({ kind: 'engine_restart', lang: session.key, code: 'ok', detail: 'restarted by the team' });
      return true;
    } catch (err) {
      // Closed meanwhile (the credit ran out while it opened): already told and logged.
      if (!this.#isCurrent(session, generation)) return false;
      const message = errorText(err);
      session.problem = { code: engineErrorCode(message, closeCodeOf(message)), detail: message, atMs: this.#o.now() };
      this.#event({ kind: 'engine_restart', lang: session.key, code: session.problem.code, detail: `restart failed: ${message}` });
      if (session.problem.code === 'credits') this.#halt(session.key, message);
      // No engine now; the team can press again (restart also starts a missing engine).
      this.#o.events.onNotice?.({ language: session.language, message: `translation restart failed: ${String(err)}`, level: 'warn' });
      return false;
    } finally {
      session.restarting = false;
      if (session.generation === generation) session.starting = null;
      this.#emitState();
    }
  }

  #newPacer(session: LanguageSession, sampleRate: number): AudioPacer {
    session.pacerRate = sampleRate;
    return new AudioPacer({
      sampleRate,
      onEvent: (e) => {
        this.#onPacing(session, e);
      },
    });
  }

  #leadSession(): LanguageSession | undefined {
    for (const session of this.#sessions.values()) if (session.engine !== null) return session;
    return undefined;
  }

  #onEngineEvent(session: LanguageSession, event: SessionEvent): void {
    switch (event.type) {
      case 'open':
        session.connected = true;
        session.reconnectFailing = false;
        this.#emitState();
        break;
      case 'audio': {
        const now = this.#o.now();
        if (!this.#admit(session.audioTurns, now, session.language, 'audio')) break;
        session.lastOutputAtMs = now;
        session.latency.onOutput(now, this.#onsets.onset);
        session.pacer?.push(bufferToInt16(event.pcm));
        break;
      }
      case 'text': {
        const pass = this.#admit(session.textTurns, this.#o.now(), session.language, 'text');
        if (event.final) session.textTurns.end();
        if (!pass) break;
        for (const p of event.final ? session.flow.onTurnEnd(event.text) : session.flow.onFragment(event.text)) {
          this.#o.events.onText?.({ language: session.language, ...p });
        }
        break;
      }
      case 'source_text': {
        // Every session transcribes the same speaker; only the first live one is listened to.
        if (this.#leadSession() !== session) break;
        const pass = this.#admit(this.#sourceTurns, this.#o.now(), null, 'source text');
        if (event.final) this.#sourceTurns.end();
        if (!pass) break;
        for (const p of event.final ? this.#sourceFlow.onTurnEnd(event.text) : this.#sourceFlow.onFragment(event.text)) {
          this.#o.events.onSourceText?.(p);
        }
        break;
      }
      case 'language':
        if (this.#source.setSource(event.code, this.#o.now())) this.#recomputeMutes();
        break;
      case 'drop': {
        session.connected = false;
        const now = this.#o.now();
        const code = engineErrorCode(event.reason, event.code ?? closeCodeOf(event.reason));
        session.dropAtMs = now;
        session.dropCode = code;
        session.problem = { code, detail: event.reason, atMs: now };
        this.#o.events.onNotice?.({ language: session.language, message: `connection dropped: ${event.reason}`, level: 'warn' });
        this.#event({ kind: 'engine_drop', lang: session.key, code, detail: event.reason });
        if (code === 'credits') {
          this.#halt(session.key, event.reason);
          this.#closeEngine(session);
        }
        this.#emitState();
        break;
      }
      case 'reconnect': {
        session.connected = true;
        session.reconnectFailing = false;
        session.reconnects += 1;
        const took = session.dropAtMs !== null ? this.#o.now() - session.dropAtMs : null;
        this.#o.events.onNotice?.({ language: session.language, message: 'reconnected', level: 'info' });
        this.#event({ kind: 'engine_reconnect', lang: session.key, code: session.dropCode, ms: took, detail: took !== null ? `after ${(took / 1000).toFixed(1)} s` : null });
        session.dropAtMs = null;
        session.dropCode = null;
        session.problem = null;
        this.#emitState();
        break;
      }
      case 'error': {
        const code = engineErrorCode(event.message);
        if (event.reconnectFailures !== undefined) {
          // Not a short blip any more: the team must see that this language is down.
          session.reconnectFailing = true;
          // The reason is the drop that started it, when there was one.
          session.problem = { code: session.dropCode ?? code, detail: (session.dropCode !== null ? session.problem?.detail : null) ?? event.message, atMs: this.#o.now() };
          this.#o.events.onNotice?.({ language: session.language, message: event.message, level: 'warn' });
          this.#event({ kind: 'engine_failing', lang: session.key, code: session.dropCode ?? code, detail: event.message });
          this.#emitState();
          break;
        }
        session.problem = { code, detail: event.message, atMs: this.#o.now() };
        this.#o.events.onNotice?.({ language: session.language, message: event.message, level: 'warn' });
        this.#event({ kind: 'engine_error', lang: session.key, code, detail: event.message });
        break;
      }
      case 'closed':
        session.connected = false;
        break;
      case 'note':
      case 'usage':
        break;
    }
  }

  /** The silence filter's verdict on one piece of output; a dropped turn is logged once. */
  #admit(turns: OutputTurns, now: number, language: string | null, what: string): boolean {
    const { pass, droppedTurnStart } = turns.admit(now);
    if (droppedTurnStart) {
      const quietS = Math.round(this.#silence.quietForMs(now) / 1000);
      this.#o.events.onNotice?.({
        ...(language !== null ? { language } : {}),
        message: `silence filter: dropped ${what} that started after ${String(quietS)} s of quiet microphone (likely invented by the engine)`,
        level: 'info',
      });
    }
    return pass;
  }

  #onPacing(session: LanguageSession, e: PacingEvent): void {
    if (e.type === 'jump') {
      this.#o.events.onNotice?.({ language: session.language, message: `jumped to the live edge, dropped ${String(Math.round(e.droppedMs))} ms`, level: 'warn' });
      this.#event({ kind: 'jump_live', lang: session.key, ms: e.droppedMs, detail: `dropped ${String(Math.round(e.droppedMs))} ms` });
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
    const now = this.#o.now();
    this.#closeIfSilent(now);
    for (const session of this.#sessions.values()) this.#drain(session, now);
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
      voice: s.voice,
      consumers: s.consumers.size,
      active: s.engine !== null || s.restarting,
      connected: s.connected,
      muted: s.muted,
      lagMs: Math.round(s.pacer?.backlogMs ?? 0),
      latencyMs: s.latency.valueMs,
      speed: s.pacer?.speed ?? 1,
      droppedMs: Math.round(s.pacer?.totalDroppedMs ?? 0),
      startFailures: s.startFailures,
      reconnectFailing: s.reconnectFailing,
      capped: s.capped,
    }));
    return { churchId: this.#o.churchId, running: this.#running, startedAtMs: this.#startedAtMs, source: this.#source.source, languages, songPause: this.#songPause, songOriginal: this.#original !== null, halted: this.#halted, waitingForVoice: this.#asleep };
  }

  /**
   * LIVE-STATUS: every stream as the operator's status card shows it: its
   * state, why it is not running, the delay and how long since it last spoke.
   */
  diagnostics(): StreamDiagnostics[] {
    const now = this.#o.now();
    return [...this.#sessions.values()].map((s) => ({
      key: s.key,
      language: s.language,
      voice: s.voice,
      consumers: s.consumers.size,
      state: streamState(s, this.#halted, this.#asleep),
      problem: s.problem !== null ? { ...s.problem, detail: cleanDetail(s.problem.detail) } : null,
      latencyMs: s.latency.valueMs,
      lastOutputAgoMs: s.lastOutputAtMs !== null ? Math.max(0, now - s.lastOutputAtMs) : null,
      lagMs: Math.round(s.pacer?.backlogMs ?? 0),
      reconnects: s.reconnects,
      muted: s.muted,
    }));
  }

  #event(e: LiveEventInput): void {
    this.#o.events.onEvent?.(e);
  }

  #emitState(): void {
    this.#o.events.onState?.(this.snapshot());
  }

  async stop(): Promise<void> {
    this.#running = false;
    this.#startedAtMs = null;
    this.#original?.close();
    this.#original = null;
    const sessions = [...this.#sessions.values()];
    this.#sessions.clear();
    for (const session of sessions) await this.#stopSession(session);
    this.#mic?.close();
    await this.#o.transport.close();
    this.#emitState();
  }
}

/** The stream's state for the status card. */
function streamState(s: LanguageSession, halted: boolean, asleep: boolean): StreamState {
  if (s.capped) return 'stopped';
  if (halted && s.engine === null) return 'error';
  if (asleep) return 'waiting';
  if (s.restarting) return 'starting';
  if (s.engine === null) return s.startFailures > 0 ? 'error' : 'starting';
  if (s.reconnectFailing) return 'error';
  return s.connected ? 'running' : 'reconnecting';
}

async function closeQuietly(engine: EngineSession): Promise<void> {
  try {
    await engine.close();
  } catch {
    /* already closed or never fully opened */
  }
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
