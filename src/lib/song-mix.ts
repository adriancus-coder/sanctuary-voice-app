/**
 * The mix at songs, on the listener's phone and on the line-out page: the
 * original sound from the mixer (music and singing, as in the room) with the
 * translated reading of the section over it.
 *
 *   - the original plays at its level, set by the balance;
 *   - while the reading speaks, the original is lowered smoothly to about a
 *     quarter of it (ducking), and comes back when the reading ends;
 *   - every change is a short ramp from where the level is now, never a jump,
 *     so nothing clicks;
 *   - the original and the reading are two independent paths: the original is
 *     never held back to wait for the reading.
 *
 * Pure: the gains are driven through `GainParam`, which a Web Audio AudioParam
 * satisfies, so the timing is tested without a browser.
 */

/** While the reading speaks, the original is at this share of its level. */
export const DUCKED_SHARE = 0.25;
/** How fast the original goes down when the reading starts (s). */
export const DUCK_DOWN_S = 0.15;
/** How fast it comes back after the reading (s): a little slower, so it does not jump in. */
export const DUCK_UP_S = 0.6;
/** The original comes in at the start of a song over this time (s). */
export const ORIGINAL_IN_S = 0.3;
/** And leaves when the song ends over this time (s): well inside a second. */
export const ORIGINAL_OUT_S = 0.25;
/** A balance or level change while listening (s). */
export const LEVEL_CHANGE_S = 0.1;

/** The balance between music and voice: 0 is most music, 100 most voice, 50 both at full level. */
export const DEFAULT_BALANCE = 50;
/** Neither side of the balance goes below this share: the reading and the music stay audible. */
const BALANCE_FLOOR = 0.2;

export function clampBalance(value: unknown): number {
  const n = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : DEFAULT_BALANCE;
  return Math.max(0, Math.min(100, n));
}

export interface MixLevels {
  /** The original's level when nothing is read. */
  readonly music: number;
  /** The reading's level. */
  readonly voice: number;
  /** The original's level while the reading speaks. */
  readonly musicDucked: number;
}

/** The levels a balance gives. Each side is full from the middle towards it, and falls to 20 % at the far end. */
export function mixLevels(balance: number): MixLevels {
  const b = clampBalance(balance);
  const music = b <= 50 ? 1 : 1 - ((b - 50) / 50) * (1 - BALANCE_FLOOR);
  const voice = b >= 50 ? 1 : BALANCE_FLOOR + (b / 50) * (1 - BALANCE_FLOOR);
  return { music, voice, musicDucked: music * DUCKED_SHARE };
}

/** The part of an AudioParam the mix uses. */
export interface GainParam {
  value: number;
  cancelScheduledValues(startTime: number): unknown;
  setValueAtTime(value: number, startTime: number): unknown;
  linearRampToValueAtTime(value: number, endTime: number): unknown;
}

/** Moves a gain to `to` over `seconds`, starting from where it is now: a ramp, never a jump. */
export function rampTo(param: GainParam, to: number, seconds: number, now: number): void {
  const from = param.value;
  param.cancelScheduledValues(now);
  param.setValueAtTime(from, now);
  param.linearRampToValueAtTime(to, now + Math.max(0.01, seconds));
}

/**
 * The original's level over a song: in at the start, down while the reading
 * speaks, back after it, out at the end; the balance can change at any time.
 */
export class SongMix {
  readonly #music: GainParam;
  readonly #voice: GainParam;
  readonly #now: () => number;
  #levels: MixLevels;
  /** The original is wanted (a song is on and the person has it on). */
  #on = false;
  /** The reading is speaking now. */
  #reading = false;

  constructor(music: GainParam, voice: GainParam, now: () => number, balance = DEFAULT_BALANCE) {
    this.#music = music;
    this.#voice = voice;
    this.#now = now;
    this.#levels = mixLevels(balance);
    music.value = 0;
    voice.value = this.#levels.voice;
  }

  get levels(): MixLevels {
    return this.#levels;
  }

  #musicTarget(): number {
    if (!this.#on) return 0;
    return this.#reading ? this.#levels.musicDucked : this.#levels.music;
  }

  /** The song started (on) or ended (off). */
  setOriginal(on: boolean): void {
    if (on === this.#on) return;
    this.#on = on;
    rampTo(this.#music, this.#musicTarget(), on ? ORIGINAL_IN_S : ORIGINAL_OUT_S, this.#now());
  }

  /** The reading started (true) or ended (false). */
  setReading(reading: boolean): void {
    if (reading === this.#reading) return;
    this.#reading = reading;
    if (this.#on) rampTo(this.#music, this.#musicTarget(), reading ? DUCK_DOWN_S : DUCK_UP_S, this.#now());
  }

  setBalance(balance: number): void {
    this.#levels = mixLevels(balance);
    const now = this.#now();
    rampTo(this.#voice, this.#levels.voice, LEVEL_CHANGE_S, now);
    if (this.#on) rampTo(this.#music, this.#musicTarget(), LEVEL_CHANGE_S, now);
  }
}
