/**
 * SILENCE-GENTLE: sends audio that was held back at the pace it was spoken, not
 * in one burst, so the engine hears continuous speech.
 *
 * Whatever is waiting when `pace` is called goes out at real time. By then as
 * much new speech has arrived behind it, and at real time that delay would stay
 * for good; so the rest goes CATCH_UP_RATE times as fast until nothing waits
 * and the audio is live again. Nothing is dropped and the order never changes.
 */
export const CATCH_UP_RATE = 1.25;

export class PacedOutbox {
  #items: { readonly buf: Buffer; readonly ms: number }[] = [];
  #queuedMs = 0;
  /** Of what waits, this much goes out at real time before catching up begins. */
  #realTimeMs = 0;
  #creditMs = 0;
  #lastAt = 0;

  /** Audio waiting to be sent (ms). */
  get queuedMs(): number {
    return this.#queuedMs;
  }

  get empty(): boolean {
    return this.#items.length === 0;
  }

  push(buf: Buffer, ms: number): void {
    this.#items.push({ buf, ms });
    this.#queuedMs += ms;
  }

  /** Lets go of the oldest audio beyond `maxMs`: only for an engine that takes too long to open. */
  trim(maxMs: number): void {
    while (this.#queuedMs > maxMs && this.#items.length > 1) this.#shift();
  }

  /** Starts sending what waits now, at real time. */
  pace(now: number): void {
    // Already under way: the clock goes on, so that nothing jumps ahead.
    if (this.#realTimeMs <= 0 && this.#creditMs === 0) this.#lastAt = now;
    this.#realTimeMs = this.#queuedMs;
  }

  /** What is due by now, in order. */
  due(now: number): { readonly buf: Buffer; readonly ms: number }[] {
    const out: { readonly buf: Buffer; readonly ms: number }[] = [];
    this.#creditMs += Math.max(0, now - this.#lastAt) * (this.#realTimeMs > 0 ? 1 : CATCH_UP_RATE);
    this.#lastAt = now;
    for (let first = this.#items[0]; first !== undefined && this.#creditMs >= first.ms; first = this.#items[0]) {
      this.#creditMs -= first.ms;
      this.#realTimeMs -= first.ms;
      out.push(first);
      this.#shift();
    }
    if (this.empty) this.clear();
    return out;
  }

  clear(): void {
    this.#items = [];
    this.#queuedMs = 0;
    this.#realTimeMs = 0;
    this.#creditMs = 0;
  }

  #shift(): void {
    this.#queuedMs -= this.#items.shift()?.ms ?? 0;
  }
}
