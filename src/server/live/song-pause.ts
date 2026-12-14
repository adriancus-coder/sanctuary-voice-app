/**
 * Pauses the translation of the speech while a song is on the worship app's
 * screen.
 *
 * Singing picked up by the microphone translates badly and competes with the
 * song's own translated lyrics, and every second of it is paid engine time. So
 * when the worship app puts a song section on screen the speech translation is
 * paused, and it resumes a few seconds after the song is cleared (the leader
 * usually speaks right after, and a short wait keeps a quick switch between two
 * songs from waking the engine in between).
 *
 * The operator can override either way for the rest of the song: "Reia acum"
 * resumes (the lyrics were left on screen while the pastor speaks), "Pune pauză"
 * pauses (the church turned the automatic pause off, or wants it back). The
 * override ends with the song.
 */
import type { SongPauseView } from './service.ts';

/**
 * How long after a song is cleared the speech translation resumes: long enough
 * that moving straight to the next song does not wake the engine in between,
 * short enough that the first words after the song are not lost (Adrian asked
 * for 1.5 s on 2026-12-14; it was 3 s).
 */
export const RESUME_AFTER_SONG_MS = 1500;

export interface SongPauseTimers {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

const realTimers: SongPauseTimers = {
  set(fn, ms) {
    const timer = setTimeout(fn, ms);
    timer.unref();
    return timer;
  },
  clear(handle) {
    clearTimeout(handle as ReturnType<typeof setTimeout>);
  },
};

export interface SongPauseDeps {
  /** Where the pause is applied (the live service registry). */
  readonly apply: (churchId: string, view: SongPauseView) => void;
  /** Whether this church pauses the speech automatically during songs. */
  readonly enabled: (churchId: string) => boolean;
  readonly resumeAfterMs?: number;
  readonly timers?: SongPauseTimers;
}

interface ChurchPause {
  song: boolean;
  /** The operator's choice for this song; null follows the church setting. */
  manual: 'pause' | 'resume' | null;
  /** The resume scheduled after the song was cleared. */
  timer: unknown;
}

export class SongPause {
  readonly #d: SongPauseDeps;
  readonly #timers: SongPauseTimers;
  readonly #resumeAfterMs: number;
  readonly #churches = new Map<string, ChurchPause>();

  constructor(deps: SongPauseDeps) {
    this.#d = deps;
    this.#timers = deps.timers ?? realTimers;
    this.#resumeAfterMs = deps.resumeAfterMs ?? RESUME_AFTER_SONG_MS;
  }

  #church(churchId: string): ChurchPause {
    let c = this.#churches.get(churchId);
    if (!c) {
      c = { song: false, manual: null, timer: null };
      this.#churches.set(churchId, c);
    }
    return c;
  }

  #cancelResume(c: ChurchPause): void {
    if (c.timer === null) return;
    this.#timers.clear(c.timer);
    c.timer = null;
  }

  view(churchId: string): SongPauseView {
    const c = this.#churches.get(churchId);
    if (!c?.song) return { song: false, paused: false };
    const paused = c.manual === 'resume' ? false : c.manual === 'pause' ? true : this.#d.enabled(churchId);
    return { song: true, paused };
  }

  #apply(churchId: string): void {
    this.#d.apply(churchId, this.view(churchId));
  }

  /** A song section is on screen (sent for every section; repeats change nothing). */
  songOn(churchId: string): void {
    const c = this.#church(churchId);
    this.#cancelResume(c);
    if (c.song) return;
    c.song = true;
    this.#apply(churchId);
  }

  /** The song was cleared (or the worship app left): resume after a short wait. */
  songOff(churchId: string): void {
    const c = this.#churches.get(churchId);
    if (!c?.song || c.timer !== null) return;
    c.timer = this.#timers.set(() => {
      c.timer = null;
      this.#churches.delete(churchId);
      this.#apply(churchId);
    }, this.#resumeAfterMs);
  }

  /** The operator resumes the speech translation for the rest of this song. */
  resume(churchId: string): SongPauseView {
    const c = this.#churches.get(churchId);
    if (c?.song) {
      c.manual = 'resume';
      this.#apply(churchId);
    }
    return this.view(churchId);
  }

  /** The operator pauses the speech translation for the rest of this song. */
  pause(churchId: string): SongPauseView {
    const c = this.#churches.get(churchId);
    if (c?.song) {
      c.manual = 'pause';
      this.#apply(churchId);
    }
    return this.view(churchId);
  }

  /** The church's setting changed: apply it to a song already on screen. */
  refresh(churchId: string): void {
    if (this.#churches.get(churchId)?.song) this.#apply(churchId);
  }

  close(): void {
    for (const c of this.#churches.values()) this.#cancelResume(c);
    this.#churches.clear();
  }
}
