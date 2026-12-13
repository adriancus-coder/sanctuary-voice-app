/**
 * The operator's monitor, without the browser audio stack: which streams can be
 * heard, how loud, what the panel says, and which LiveKit track is the one to
 * play. Kept apart from monitor.ts so all of it runs in a plain test.
 *
 * The rule on cost: the monitor only plays streams that are already running
 * (a listener, a line-out or a worship screen keeps them open). It never starts
 * one, because each stream is paid engine time under the church's cap; a
 * language nobody listens to says so instead.
 */
import { DEFAULT_VOICE, streamTrackName } from '../../../src/lib/voices.ts';
import type { LanguageState, ServiceSnapshot } from '../listener/realtime.ts';

/** Volume steps the − and + buttons move through, in percent. Above 100 is boost. */
export const VOLUME_STEPS: readonly number[] = [0, 25, 50, 75, 100, 125, 150, 200, 250, 300, 400];
export const DEFAULT_VOLUME = 100;
/** 400 % is +12 dB: enough to lift a quiet translation; the limiter keeps the peaks clean. */
export const MAX_VOLUME = 400;

/**
 * The peak protection after the boost: a fast compressor used as a limiter. Its
 * ceiling sits a little under full scale, so boosted speech is held there
 * instead of clipping.
 */
export const LIMITER = {
  thresholdDb: -6,
  kneeDb: 0,
  ratio: 20,
  attackS: 0.003,
  releaseS: 0.15,
} as const;

/** Gain reduction (dB, positive) from which the panel says the limiter is holding the peaks. */
export const LIMITING_SHOWN_FROM_DB = 1;

export function clampVolume(percent: number): number {
  if (!Number.isFinite(percent)) return DEFAULT_VOLUME;
  return Math.max(0, Math.min(MAX_VOLUME, Math.round(percent)));
}

/** The gain node value for a volume in percent (100 % = 1, unchanged). */
export function gainOf(percent: number): number {
  return clampVolume(percent) / 100;
}

/** How much a volume lifts the sound, in whole dB; 0 at or under 100 %. */
export function boostDb(percent: number): number {
  const p = clampVolume(percent);
  return p <= 100 ? 0 : Math.round(20 * Math.log10(p / 100));
}

/** The next step up (+1) or down (−1) from `percent`, also from a value between steps. */
export function stepVolume(percent: number, direction: 1 | -1): number {
  const p = clampVolume(percent);
  if (direction > 0) return VOLUME_STEPS.find((s) => s > p) ?? MAX_VOLUME;
  return [...VOLUME_STEPS].reverse().find((s) => s < p) ?? 0;
}

/** A saved volume (localStorage text) made safe. */
export function parseSavedVolume(saved: string | null): number {
  if (saved === null || saved.trim() === '') return DEFAULT_VOLUME;
  return clampVolume(Number(saved));
}

/** RMS of a block of samples as a meter level 0..1 (−60 dB and below is 0, full scale is 1). */
export function meterLevel(samples: readonly number[] | Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (const s of samples) sum += s * s;
  const rms = Math.sqrt(sum / samples.length);
  if (rms <= 0) return 0;
  return Math.max(0, Math.min(1, 1 + (20 * Math.log10(rms)) / 60));
}

/** One stream the operator can pick: a language in one voice. */
export interface MonitorStream {
  readonly language: string;
  /** null = the default voice (woman); otherwise the voice id ("Charon" = man). */
  readonly voice: string | null;
}

export function streamKeyOf(stream: MonitorStream): string {
  return streamTrackName(stream.language, stream.voice);
}

export function sameStream(a: MonitorStream | null, b: MonitorStream | null): boolean {
  return a !== null && b !== null && a.language === b.language && a.voice === b.voice;
}

/** Which voice a stream speaks in, as a label key: the default stream is the woman's voice. */
export function voiceLabelKey(voice: string | null): 'monitor.voice.woman' | 'monitor.voice.man' {
  return voice === null || voice === DEFAULT_VOICE ? 'monitor.voice.woman' : 'monitor.voice.man';
}

/** The streams running now, so the monitor costs nothing extra. Empty while the service is stopped. */
export function runningStreams(service: ServiceSnapshot | null): MonitorStream[] {
  if (service?.running !== true) return [];
  return service.languages.filter((l) => l.active).map((l) => ({ language: l.language, voice: l.voice }));
}

function stateOf(service: ServiceSnapshot | null, stream: MonitorStream): LanguageState | undefined {
  return service?.languages.find((l) => l.language === stream.language && l.voice === stream.voice);
}

/**
 * What the monitor panel says. `link` is the monitor's own LiveKit connection;
 * `hasTrack` whether the chosen stream's track is attached right now.
 */
export type MonitorStatus =
  | 'off'
  | 'connecting'
  | 'reconnecting'
  | 'not-running'
  | 'capped'
  | 'same-language'
  | 'engine-reconnecting'
  | 'waiting-track'
  | 'muted'
  | 'playing';

export interface MonitorStatusInput {
  readonly service: ServiceSnapshot | null;
  readonly chosen: MonitorStream | null;
  readonly on: boolean;
  readonly link: 'connecting' | 'connected' | 'reconnecting';
  readonly hasTrack: boolean;
  readonly mutedLocally: boolean;
}

export function monitorStatus(input: MonitorStatusInput): MonitorStatus {
  const { service, chosen, on, link, hasTrack, mutedLocally } = input;
  if (!on || chosen === null) return 'off';
  const state = stateOf(service, chosen);
  // Stopped, or nobody listens any more: the monitor waits and comes back when it runs again.
  if (service?.running !== true || state === undefined) return 'not-running';
  if (state.capped === true) return 'capped';
  if (!state.active) return 'not-running';
  if (link === 'connecting') return 'connecting';
  if (link === 'reconnecting') return 'reconnecting';
  if (state.muted) return 'same-language';
  if (!state.connected) return 'engine-reconnecting';
  if (!hasTrack) return 'waiting-track';
  return mutedLocally ? 'muted' : 'playing';
}

/**
 * Follows the one LiveKit track the operator wants to hear. The worker publishes
 * a language's track again after a rejoin, and a language that restarts (the
 * delay fix, a song pause, the last listener leaving and a new one coming)
 * publishes a fresh one under the same name; each time, the new track is the
 * one to play, with no tap from the operator.
 */
export class TrackFollower {
  #wanted: string | null = null;
  #currentId: string | null = null;

  get wanted(): string | null {
    return this.#wanted;
  }

  get attached(): boolean {
    return this.#currentId !== null;
  }

  /** A new stream chosen (or none): whatever plays now is not it any more. */
  want(trackName: string | null): void {
    if (trackName === this.#wanted) return;
    this.#wanted = trackName;
    this.#currentId = null;
  }

  /** Whether a published track should be subscribed to. */
  shouldSubscribe(trackName: string): boolean {
    return trackName === this.#wanted;
  }

  /**
   * A track arrived. 'attach' = play this one (it replaces any other);
   * 'same' = already playing it; 'ignore' = not the stream we want.
   */
  offer(trackName: string, trackId: string): 'attach' | 'same' | 'ignore' {
    if (trackName !== this.#wanted) return 'ignore';
    if (trackId === this.#currentId) return 'same';
    this.#currentId = trackId;
    return 'attach';
  }

  /** A track went away; true when it was the one playing (detach it). */
  lost(trackId: string): boolean {
    if (trackId !== this.#currentId) return false;
    this.#currentId = null;
    return true;
  }

  /** The room itself went away: nothing is attached until a track arrives again. */
  reset(): void {
    this.#currentId = null;
  }
}
