/**
 * Measures the engine's translation delay for real, from the audio itself:
 * the time between the speaker starting to talk after a pause and the first
 * translated audio that follows. This is the delay every listener of a language
 * shares, before any network or phone delay is added.
 *
 * `SpeechOnsetDetector` watches the microphone level and notes each moment
 * speech begins after a stretch of quiet. `FirstAudioLatency` (one per
 * language) pairs each such onset with the first translated audio that arrives
 * after the engine's own output had gone quiet, and keeps a smoothed value.
 * An onset that lands while the previous sentence's translation is still coming
 * out is skipped rather than guessed at, so the number only moves on clean
 * measurements.
 */
export interface OnsetOptions {
  /** RMS level (0..1) above which a frame counts as speech. */
  readonly speechRms?: number;
  /** Quiet needed before the next speech counts as a new onset. */
  readonly quietMs?: number;
}

export class SpeechOnsetDetector {
  readonly #speechRms: number;
  readonly #quietMs: number;
  #quietFor = Number.POSITIVE_INFINITY;
  #seq = 0;
  #onsetAt: number | null = null;

  constructor(options: OnsetOptions = {}) {
    this.#speechRms = options.speechRms ?? 0.015;
    this.#quietMs = options.quietMs ?? 600;
  }

  /** Feed one microphone frame: its level, its length, and the time it arrived. */
  onFrame(level: number, frameMs: number, nowMs: number): void {
    if (level >= this.#speechRms) {
      if (this.#quietFor >= this.#quietMs) {
        this.#seq += 1;
        this.#onsetAt = nowMs;
      }
      this.#quietFor = 0;
    } else {
      this.#quietFor += frameMs;
    }
  }

  /** The latest onset: a counter that increases with each one, and when it happened. */
  get onset(): { readonly seq: number; readonly atMs: number } | null {
    return this.#onsetAt === null ? null : { seq: this.#seq, atMs: this.#onsetAt };
  }
}

export interface LatencyOptions {
  /** Output must have been quiet this long for arriving audio to count as "first". */
  readonly burstGapMs?: number;
  /** Weight of a new sample in the smoothed value (0..1). */
  readonly smoothing?: number;
  /** Samples above this are not believed (a reconnect, a long silence). */
  readonly maxMs?: number;
}

export class FirstAudioLatency {
  readonly #burstGapMs: number;
  readonly #smoothing: number;
  readonly #maxMs: number;
  #lastOutputAt: number | null = null;
  #matchedSeq = 0;
  #valueMs: number | null = null;
  #samples = 0;

  constructor(options: LatencyOptions = {}) {
    this.#burstGapMs = options.burstGapMs ?? 400;
    this.#smoothing = options.smoothing ?? 0.3;
    this.#maxMs = options.maxMs ?? 30_000;
  }

  /** Call when translated audio arrives from the engine. */
  onOutput(nowMs: number, onset: { readonly seq: number; readonly atMs: number } | null): void {
    const outputWasQuiet = this.#lastOutputAt === null || nowMs - this.#lastOutputAt >= this.#burstGapMs;
    if (onset && onset.seq > this.#matchedSeq) {
      if (outputWasQuiet && nowMs >= onset.atMs) {
        const sample = nowMs - onset.atMs;
        if (sample <= this.#maxMs) {
          this.#valueMs = this.#valueMs === null ? sample : this.#valueMs * (1 - this.#smoothing) + sample * this.#smoothing;
          this.#samples += 1;
        }
      }
      // Measured or skipped, this onset is spent: it is never paired with later audio.
      this.#matchedSeq = onset.seq;
    }
    this.#lastOutputAt = nowMs;
  }

  /** Onsets up to `seq` are never paired (they happened before this measurer existed). */
  skipOnsetsUpTo(seq: number): void {
    this.#matchedSeq = Math.max(this.#matchedSeq, seq);
  }

  /** Smoothed first-audio delay in ms; null until one clean measurement exists. */
  get valueMs(): number | null {
    return this.#valueMs === null ? null : Math.round(this.#valueMs);
  }
  get samples(): number {
    return this.#samples;
  }
}
