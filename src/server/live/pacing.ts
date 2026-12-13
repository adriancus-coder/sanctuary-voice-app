/**
 * Keeping up with a fast speaker.
 *
 * The engine can deliver translated audio faster than real time (it emits a
 * whole sentence at once). If we simply fed it to the listener's track as it
 * arrived, the audio would race ahead and then starve; if we always played at
 * 1× it would drift further and further behind the speaker. So translated audio
 * goes into a short queue and is paced out at real time, and when the queue
 * grows we catch up:
 *
 *   - backlog over ~4 s  → play 1.15× (pitch preserved; see dsp.ts) until caught
 *     up (hysteresis: we only drop back to 1× once the backlog is small again);
 *   - backlog over ~12 s → give up catching up gradually and jump to the live
 *     edge, dropping all but a short tail, logged and shown to the operator.
 *
 * `PacingController` is the pure decision logic in milliseconds of audio: it
 * knows nothing about samples, so it is exhaustively unit-testable. `AudioPacer`
 * (same file) binds it to a real PCM buffer and the time-stretcher.
 */
import { timeStretch } from './dsp.ts';

export interface PacingThresholds {
  /** Above this backlog, speed up. */
  readonly fastMs: number;
  /** Drop back to 1× once the backlog falls below this (hysteresis). */
  readonly resumeMs: number;
  /** Above this backlog, abandon catching-up and jump to the live edge. */
  readonly jumpMs: number;
  /** How much audio to keep when jumping to the live edge. */
  readonly liveEdgeTailMs: number;
  /** Catch-up playback rate. */
  readonly fastSpeed: number;
}

export const DEFAULT_THRESHOLDS: PacingThresholds = {
  fastMs: 4000,
  resumeMs: 1000,
  jumpMs: 12000,
  liveEdgeTailMs: 1500,
  fastSpeed: 1.15,
};

export type PacingEvent =
  | { readonly type: 'speed'; readonly speed: number; readonly backlogMs: number }
  | { readonly type: 'jump'; readonly droppedMs: number; readonly backlogMs: number };

export class PacingController {
  readonly #t: PacingThresholds;
  #backlogMs = 0;
  #speed = 1;
  #mode: 'normal' | 'fast' = 'normal';
  #totalDroppedMs = 0;
  readonly #emit: (e: PacingEvent) => void;

  constructor(thresholds: Partial<PacingThresholds> = {}, onEvent: (e: PacingEvent) => void = () => undefined) {
    this.#t = { ...DEFAULT_THRESHOLDS, ...thresholds };
    this.#emit = onEvent;
  }

  get backlogMs(): number {
    return this.#backlogMs;
  }
  get speed(): number {
    return this.#speed;
  }
  get totalDroppedMs(): number {
    return this.#totalDroppedMs;
  }

  /** Translated audio arrived from the engine. */
  enqueue(ms: number): void {
    if (ms <= 0) return;
    this.#backlogMs += ms;
    this.#reevaluate();
  }

  /**
   * `outputMs` of wall time has passed and we want that much audio for the
   * track. Returns how many milliseconds of queued (source-time) audio to
   * consume for it — more than `outputMs` while speeding up. If the queue is
   * short, the returned value is smaller than requested and the caller fills
   * the rest with silence (an audible gap only when the engine itself is
   * behind, never from the pacing).
   */
  consume(outputMs: number): { consumeMs: number; silenceMs: number } {
    const wanted = outputMs * this.#speed;
    const consumeMs = Math.min(wanted, this.#backlogMs);
    this.#backlogMs -= consumeMs;
    const silenceMs = Math.max(0, outputMs - consumeMs / this.#speed);
    this.#reevaluate();
    return { consumeMs, silenceMs };
  }

  /**
   * Asked for by the team ("Repară întârzierea"): jump to the live edge now,
   * whatever the backlog, keeping only the short tail. Returns the ms dropped
   * (0 when the queue was already at the live edge).
   */
  jumpToLive(): number {
    if (this.#backlogMs <= this.#t.liveEdgeTailMs) return 0;
    return this.#jump();
  }

  #jump(): number {
    const dropped = this.#backlogMs - this.#t.liveEdgeTailMs;
    this.#backlogMs = this.#t.liveEdgeTailMs;
    this.#totalDroppedMs += dropped;
    if (this.#mode === 'fast') {
      this.#mode = 'normal';
      this.#speed = 1;
    }
    this.#emit({ type: 'jump', droppedMs: dropped, backlogMs: this.#backlogMs });
    return dropped;
  }

  #reevaluate(): void {
    const t = this.#t;
    if (this.#backlogMs > t.jumpMs) {
      this.#jump();
      return;
    }
    if (this.#mode === 'normal' && this.#backlogMs > t.fastMs) {
      this.#mode = 'fast';
      this.#speed = t.fastSpeed;
      this.#emit({ type: 'speed', speed: this.#speed, backlogMs: this.#backlogMs });
    } else if (this.#mode === 'fast' && this.#backlogMs < t.resumeMs) {
      this.#mode = 'normal';
      this.#speed = 1;
      this.#emit({ type: 'speed', speed: this.#speed, backlogMs: this.#backlogMs });
    }
  }
}

function msToSamples(ms: number, sampleRate: number): number {
  return Math.round((ms / 1000) * sampleRate);
}
function samplesToMs(samples: number, sampleRate: number): number {
  return (samples / sampleRate) * 1000;
}

export interface AudioPacerOptions {
  readonly sampleRate: number;
  readonly thresholds?: Partial<PacingThresholds>;
  readonly onEvent?: (e: PacingEvent) => void;
}

/**
 * Binds the controller to a real PCM16 mono ring of samples and the pitch-
 * preserving time-stretcher. `push` adds engine audio; `pull(frameMs)` returns
 * exactly one output frame to publish to the track, padding with silence if the
 * engine is behind.
 */
export class AudioPacer {
  readonly #rate: number;
  readonly #ctl: PacingController;
  #buffer: Int16Array[] = [];
  #bufferedSamples = 0;

  constructor(options: AudioPacerOptions) {
    this.#rate = options.sampleRate;
    this.#ctl = new PacingController(options.thresholds ?? {}, options.onEvent ?? (() => undefined));
  }

  get backlogMs(): number {
    return this.#ctl.backlogMs;
  }
  get speed(): number {
    return this.#ctl.speed;
  }
  get totalDroppedMs(): number {
    return this.#ctl.totalDroppedMs;
  }

  push(pcm: Int16Array): void {
    if (pcm.length === 0) return;
    this.#buffer.push(pcm);
    this.#bufferedSamples += pcm.length;
    this.#ctl.enqueue(samplesToMs(pcm.length, this.#rate));
    this.#dropToBacklog();
  }

  /** Jumps to the live edge now (the team asked); returns the ms of audio dropped. */
  jumpToLive(): number {
    const dropped = this.#ctl.jumpToLive();
    this.#dropToBacklog();
    return dropped;
  }

  /**
   * After a jump the controller's backlog is shorter than what is buffered:
   * drop the oldest samples so what plays next really is the live edge, not
   * the start of the old queue.
   */
  #dropToBacklog(): void {
    const excess = this.#bufferedSamples - msToSamples(this.#ctl.backlogMs, this.#rate);
    if (excess > 0) this.#take(excess);
  }

  /** Produces one output frame of `frameMs`, consuming from the queue at the current speed. */
  pull(frameMs: number): Int16Array {
    const outSamples = msToSamples(frameMs, this.#rate);
    const { consumeMs } = this.#ctl.consume(frameMs);
    const consumeSamples = Math.min(msToSamples(consumeMs, this.#rate), this.#bufferedSamples);
    const input = this.#take(consumeSamples);
    if (input.length === 0) return new Int16Array(outSamples); // silence while the engine is behind
    // Time-stretch the consumed input to exactly one frame (compresses when speeding up).
    return timeStretch(input, this.#rate, outSamples);
  }

  #take(n: number): Int16Array {
    if (n <= 0) return new Int16Array(0);
    const out = new Int16Array(n);
    let filled = 0;
    while (filled < n && this.#buffer.length > 0) {
      const head = this.#buffer[0];
      if (head === undefined) break;
      const need = n - filled;
      if (head.length <= need) {
        out.set(head, filled);
        filled += head.length;
        this.#buffer.shift();
      } else {
        out.set(head.subarray(0, need), filled);
        this.#buffer[0] = head.subarray(need);
        filled += need;
      }
    }
    this.#bufferedSamples -= filled;
    return filled === n ? out : out.subarray(0, filled);
  }
}
