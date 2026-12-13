/**
 * The media transport seam. Real audio to and from phones goes over WebRTC
 * through LiveKit Cloud, but the live orchestration (LiveService) depends only
 * on this small interface, so it is driven in tests by an in-memory transport
 * and, in production, by a LiveKit worker (see transport-livekit.ts) without the
 * orchestration knowing the difference.
 *
 *   - the operator publishes the microphone → the worker subscribes to it here
 *     as a stream of 16 kHz mono PCM16 frames;
 *   - the worker publishes one translated audio track per language → each is a
 *     TrackSink the pacer writes output frames to.
 */
export interface MicStream {
  /** Registers a handler for each 16 kHz mono PCM16 mic frame. */
  onFrame(handler: (pcm: Int16Array) => void): void;
  close(): void;
}

export interface TrackSink {
  readonly language: string;
  readonly sampleRate: number;
  /** Publishes one output frame (mono PCM16 at `sampleRate`). */
  writeFrame(pcm: Int16Array): void;
  close(): void;
}

export interface MediaTransport {
  /** Begin receiving the operator's microphone for this service. */
  openMic(): Promise<MicStream>;
  /**
   * Begin publishing one translated audio track. `language` is the stream's key:
   * the language code, or language and voice ("ro_Charon") for a chosen voice.
   */
  openTrack(language: string, sampleRate: number): Promise<TrackSink>;
  close(): Promise<void>;
}

/** In-memory transport for tests: feed mic frames, inspect what each track received. */
export class MockTransport implements MediaTransport {
  readonly #micHandlers: ((pcm: Int16Array) => void)[] = [];
  readonly tracks = new Map<string, { sampleRate: number; frames: Int16Array[]; closed: boolean }>();
  /** Every track opened, in order (a language opened twice appears twice). */
  readonly opened: { readonly language: string; readonly record: { closed: boolean } }[] = [];
  /** Test controls: the next track opens fail with this message, or wait for `releaseTracks()`. */
  failTracks: string | null = null;
  holdTracks = false;
  #held: (() => void)[] = [];
  #micClosed = false;

  releaseTracks(): void {
    const held = this.#held;
    this.#held = [];
    for (const resolve of held) resolve();
  }

  openMic(): Promise<MicStream> {
    return Promise.resolve({
      onFrame: (h) => this.#micHandlers.push(h),
      close: () => {
        this.#micClosed = true;
      },
    });
  }

  async openTrack(language: string, sampleRate: number): Promise<TrackSink> {
    if (this.holdTracks) {
      await new Promise<void>((resolve) => {
        this.#held.push(resolve);
      });
    }
    if (this.failTracks !== null) throw new Error(this.failTracks);
    const rec = { sampleRate, frames: [] as Int16Array[], closed: false };
    this.tracks.set(language, rec);
    this.opened.push({ language, record: rec });
    return {
      language,
      sampleRate,
      writeFrame: (pcm) => rec.frames.push(pcm),
      close: () => {
        rec.closed = true;
      },
    };
  }

  close(): Promise<void> {
    this.#micClosed = true;
    for (const t of this.tracks.values()) t.closed = true;
    return Promise.resolve();
  }

  /** Test helper: push a mic frame to every subscriber. */
  pushMic(pcm: Int16Array): void {
    for (const h of this.#micHandlers) h(pcm);
  }

  get micClosed(): boolean {
    return this.#micClosed;
  }
  /** Total non-silent samples a language's track received (quick assertion helper). */
  nonSilentSamples(language: string): number {
    const rec = this.tracks.get(language);
    if (!rec) return 0;
    let n = 0;
    for (const f of rec.frames) for (const s of f) if (s !== 0) n++;
    return n;
  }
}
