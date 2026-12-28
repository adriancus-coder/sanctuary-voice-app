/**
 * The silence filter (audit H11): translated output that starts while the
 * microphone has been quiet for a long while is not passed on.
 *
 * A live translation model can produce speech or text with no speech going
 * in: during a long pause, a silent prayer, an empty room. Those invented
 * sentences would reach every phone. The filter watches the microphone level
 * and, per output stream, groups the engine's output into turns (a run of
 * output with no gap longer than `turnGapMs`). A turn that begins after the
 * microphone has stayed under the threshold for `holdMs` is dropped whole,
 * audio and text.
 *
 * It is deliberately cautious, because dropping real words is worse than
 * letting an invented one through:
 *   - the threshold is low (default −50 dBFS RMS), well under soft speech, so
 *     a quiet speaker or a softly spoken prayer counts as voice;
 *   - `holdMs` (default 15 s) is much longer than the engine's own delay
 *     (a few seconds), so the translation of the last sentence before a pause
 *     always gets through;
 *   - a turn that started while there was voice is never cut, however long it
 *     runs on; a dropped turn is let through again the moment voice is heard.
 * The cost of that caution: invented output in the first `holdMs` of a pause
 * still gets through, and loud non-speech (organ, a noisy room) counts as
 * voice. Songs from the worship app are handled separately (song-pause.ts).
 */

import { SILENCE_RULES, type SilenceMode, type SilenceRule } from '../../lib/silence-saving.ts';

/** Default level under which a microphone frame counts as quiet (dBFS, RMS). */
export const DEFAULT_SILENCE_THRESHOLD_DB = -50;
/** Default quiet time after which a new output turn is dropped (ms). 0 turns the filter off. */
export const DEFAULT_SILENCE_HOLD_MS = 15_000;
/** Output from one stream separated by more than this is a new turn. */
export const DEFAULT_TURN_GAP_MS = 2_000;

export interface SilenceOptions {
  readonly thresholdDb?: number;
  readonly holdMs?: number;
  readonly turnGapMs?: number;
}

export function dbToRms(db: number): number {
  return 10 ** (db / 20);
}

export function rmsToDb(rms: number): number {
  return rms <= 0 ? -120 : Math.max(-120, 20 * Math.log10(rms));
}

/** Watches the microphone and says whether it has been quiet for long. One per service. */
export class SilenceGate {
  readonly #thresholdRms: number;
  readonly #holdMs: number;
  readonly #turnGapMs: number;
  /** When voice was last heard; the start counts as voice, so nothing is dropped in the first `holdMs`. */
  #lastVoiceAt: number;

  constructor(options: SilenceOptions = {}, startMs = 0) {
    this.#thresholdRms = dbToRms(options.thresholdDb ?? DEFAULT_SILENCE_THRESHOLD_DB);
    this.#holdMs = options.holdMs ?? DEFAULT_SILENCE_HOLD_MS;
    this.#turnGapMs = options.turnGapMs ?? DEFAULT_TURN_GAP_MS;
    this.#lastVoiceAt = startMs;
  }

  get enabled(): boolean {
    return this.#holdMs > 0;
  }

  get lastVoiceAt(): number {
    return this.#lastVoiceAt;
  }

  /** Feed one microphone frame's RMS level (0..1). */
  onLevel(level: number, nowMs: number): void {
    if (this.isVoice(level)) this.#lastVoiceAt = nowMs;
  }

  /** Whether this level counts as voice. */
  isVoice(level: number): boolean {
    return level >= this.#thresholdRms;
  }

  /** Counts as voice: used when the translation resumes after a pause, so the restart is not judged as silence. */
  markVoice(nowMs: number): void {
    this.#lastVoiceAt = nowMs;
  }

  /** How long the microphone has been quiet (ms). */
  quietForMs(nowMs: number): number {
    return Math.max(0, nowMs - this.#lastVoiceAt);
  }

  /** Whether a turn beginning now would be dropped. */
  quiet(nowMs: number): boolean {
    return this.enabled && this.quietForMs(nowMs) > this.#holdMs;
  }

  /** A turn tracker for one output stream (a language's audio, its text, the source text). */
  turns(): OutputTurns {
    return new OutputTurns(this, this.#turnGapMs);
  }
}

/** GEMINI-SAVE: after this long without any voice (songs do not count as silence) the engine sessions are closed. */
export const CLOSE_AFTER_SILENCE_MS = 5 * 60_000;
/** Speech kept while the sessions open again after such a silence, so its first sentence is translated too. Longer than the engine's 15 s to open. */
export const REOPEN_HOLD_MS = 20_000;

/** The gate closed (the microphone is no longer sent) or opened again. */
export interface GateChange {
  readonly open: boolean;
  /** How long it had been quiet (ms). */
  readonly quietMs: number;
  /** Closing: how much of the newest quiet it will keep. Opening: how much is sent first. */
  readonly bufferMs: number;
}

/**
 * Decides, frame by frame, what of the microphone goes to the engines, by the
 * church's silence mode (src/lib/silence-saving.ts). One per service.
 */
export class SendGate {
  #rule: SilenceRule;
  #held: { readonly pcm: Int16Array; readonly ms: number }[] = [];
  #heldMs = 0;
  /** Since when it has been quiet, while the gate is closed; null while it is open. */
  #quietSince: number | null = null;

  constructor(mode: SilenceMode) {
    this.#rule = SILENCE_RULES[mode];
  }

  /** Followed from the next frame on. */
  setMode(mode: SilenceMode): void {
    this.#rule = SILENCE_RULES[mode];
  }

  get open(): boolean {
    return this.#quietSince === null;
  }

  /** The frames to send now, in order: none while closed; the kept buffer and this frame when it opens. */
  pass(pcm: Int16Array, frameMs: number, quietForMs: number, now: number): { readonly frames: readonly Int16Array[]; readonly change: GateChange | null } {
    const { stopAfterMs, bufferMs } = this.#rule;
    if (stopAfterMs !== null && quietForMs >= stopAfterMs) {
      const change = this.#quietSince === null ? { open: false, quietMs: quietForMs, bufferMs } : null;
      this.#quietSince ??= now - quietForMs;
      this.#held.push({ pcm, ms: frameMs });
      this.#heldMs += frameMs;
      for (let first = this.#held[0]; first !== undefined && this.#heldMs - first.ms >= bufferMs; first = this.#held[0]) {
        this.#held.shift();
        this.#heldMs -= first.ms;
      }
      return { frames: [], change };
    }
    if (this.#quietSince === null) return { frames: [pcm], change: null };
    const change = { open: true, quietMs: now - this.#quietSince, bufferMs: this.#heldMs };
    const frames = [...this.#held.map((h) => h.pcm), pcm];
    this.#quietSince = null;
    this.clear();
    return { frames, change };
  }

  /** Forgets what is kept. */
  clear(): void {
    this.#held = [];
    this.#heldMs = 0;
  }
}

/** What `OutputTurns.admit` decided for one piece of output. */
export interface Admission {
  readonly pass: boolean;
  /** True on the first piece of a dropped turn, so the drop is reported once. */
  readonly droppedTurnStart: boolean;
}

/** Groups one stream's output into turns and decides each turn's fate. */
export class OutputTurns {
  readonly #gate: SilenceGate;
  readonly #gapMs: number;
  #open = false;
  #pass = false;
  #lastOutputAt = Number.NEGATIVE_INFINITY;
  /** Turns dropped so far on this stream. */
  dropped = 0;

  constructor(gate: SilenceGate, gapMs: number) {
    this.#gate = gate;
    this.#gapMs = gapMs;
  }

  /** Decides whether a piece of output arriving now is passed on. */
  admit(nowMs: number): Admission {
    let droppedTurnStart = false;
    if (!this.#open || nowMs - this.#lastOutputAt > this.#gapMs) {
      this.#open = true;
      this.#pass = !this.#gate.quiet(nowMs);
      if (!this.#pass) {
        this.dropped += 1;
        droppedTurnStart = true;
      }
    } else if (!this.#pass && !this.#gate.quiet(nowMs)) {
      // Voice came back during a dropped turn: what follows is real again.
      this.#pass = true;
    }
    this.#lastOutputAt = nowMs;
    return { pass: this.#pass, droppedTurnStart };
  }

  /** The engine closed the turn (a final text). */
  end(): void {
    this.#open = false;
  }
}

/**
 * Microphone level over a minute, for the server log: the quietest and the
 * loudest second. It is what the threshold is set from on a real system.
 */
export class LevelStats {
  readonly #windowMs: number;
  #secondMs = 0;
  #secondSum = 0;
  #secondFrames = 0;
  #windowMsSoFar = 0;
  #min = Number.POSITIVE_INFINITY;
  #max = 0;

  constructor(windowMs = 60_000) {
    this.#windowMs = windowMs;
  }

  /** Feed one frame; returns the minute's figures when a minute is complete, otherwise null. */
  onLevel(level: number, frameMs: number): { quietestDb: number; loudestDb: number } | null {
    this.#secondSum += level * level;
    this.#secondFrames += 1;
    this.#secondMs += frameMs;
    if (this.#secondMs < 1000) return null;
    const secondRms = Math.sqrt(this.#secondSum / this.#secondFrames);
    this.#min = Math.min(this.#min, secondRms);
    this.#max = Math.max(this.#max, secondRms);
    this.#windowMsSoFar += this.#secondMs;
    this.#secondMs = 0;
    this.#secondSum = 0;
    this.#secondFrames = 0;
    if (this.#windowMsSoFar < this.#windowMs) return null;
    const out = { quietestDb: Math.round(rmsToDb(this.#min)), loudestDb: Math.round(rmsToDb(this.#max)) };
    this.#windowMsSoFar = 0;
    this.#min = Number.POSITIVE_INFINITY;
    this.#max = 0;
    return out;
  }
}
