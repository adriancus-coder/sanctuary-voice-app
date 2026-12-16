/**
 * Which song sections the voice reads: each section once per song, when it
 * appears on the screen. A section sung again in the same song (the chorus
 * after every verse) is not read again, unless the listener asks for it from
 * the lyrics card. A new song (another title, or the song cleared) starts over.
 */
export class SongReadings {
  #song: string | null = null;
  readonly #read = new Set<string>();

  /** The song ended: the next one starts with nothing read. */
  clear(): void {
    this.#song = null;
    this.#read.clear();
  }

  /**
   * A section is on the screen. True when its voice should be read now: it has
   * a voice, and it was not read already in this song. Counts it as read.
   */
  shouldRead(song: string, hash: string, hasVoice: boolean): boolean {
    if (song !== this.#song) {
      this.#song = song;
      this.#read.clear();
    }
    if (!hasVoice || this.#read.has(hash)) return false;
    this.#read.add(hash);
    return true;
  }

  /** Whether a section was read in this song (the lyrics card offers to read it again). */
  wasRead(hash: string): boolean {
    return this.#read.has(hash);
  }
}
