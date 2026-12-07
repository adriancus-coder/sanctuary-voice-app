import type { SessionEvent, TokenUsage } from './types.ts';
import { pcmDurationMs } from './audio.ts';

/** One wall-clock-stamped line in the session record. All times are clock.now() ms. */
export type RecordEntry =
  | { readonly wall: number; readonly kind: 'feed'; readonly offsetMs: number; readonly durationMs: number }
  | { readonly wall: number; readonly kind: 'audio'; readonly bytes: number; readonly durationMs: number }
  | { readonly wall: number; readonly kind: 'text'; readonly text: string; readonly final: boolean }
  | { readonly wall: number; readonly kind: 'source_text'; readonly text: string; readonly final: boolean }
  | { readonly wall: number; readonly kind: 'language'; readonly code: string }
  | { readonly wall: number; readonly kind: 'drop'; readonly reason: string }
  | { readonly wall: number; readonly kind: 'reconnect' }
  | { readonly wall: number; readonly kind: 'error'; readonly message: string }
  | { readonly wall: number; readonly kind: 'usage'; readonly usage: TokenUsage }
  | { readonly wall: number; readonly kind: 'note'; readonly text: string }
  | { readonly wall: number; readonly kind: 'lifecycle'; readonly what: 'open' | 'feed_start' | 'feed_end' | 'finished' | 'closed' };

/**
 * Collects everything that happens in one engine session: what was fed and
 * when, what came back and when. It also keeps the translated PCM so it can be
 * written to disk afterwards.
 */
export class SessionRecorder {
  readonly entries: RecordEntry[] = [];
  readonly audioChunks: Buffer[] = [];
  readonly outputSampleRate: number;
  readonly #now: () => number;

  constructor(outputSampleRate: number, now: () => number = () => performance.now()) {
    this.outputSampleRate = outputSampleRate;
    this.#now = now;
  }

  lifecycle(what: Extract<RecordEntry, { kind: 'lifecycle' }>['what']): void {
    this.entries.push({ wall: this.#now(), kind: 'lifecycle', what });
  }

  feed(offsetMs: number, durationMs: number, wall: number = this.#now()): void {
    this.entries.push({ wall, kind: 'feed', offsetMs, durationMs });
  }

  /** Listener compatible with EngineSession events. */
  onEvent(event: SessionEvent): void {
    const wall = this.#now();
    switch (event.type) {
      case 'open':
        this.entries.push({ wall, kind: 'lifecycle', what: 'open' });
        break;
      case 'audio':
        this.audioChunks.push(event.pcm);
        this.entries.push({ wall, kind: 'audio', bytes: event.pcm.length, durationMs: pcmDurationMs(event.pcm.length, event.sampleRate) });
        break;
      case 'text':
        this.entries.push({ wall, kind: 'text', text: event.text, final: event.final });
        break;
      case 'source_text':
        this.entries.push({ wall, kind: 'source_text', text: event.text, final: event.final });
        break;
      case 'language':
        this.entries.push({ wall, kind: 'language', code: event.code });
        break;
      case 'drop':
        this.entries.push({ wall, kind: 'drop', reason: event.reason });
        break;
      case 'reconnect':
        this.entries.push({ wall, kind: 'reconnect' });
        break;
      case 'error':
        this.entries.push({ wall, kind: 'error', message: event.message });
        break;
      case 'usage':
        this.entries.push({ wall, kind: 'usage', usage: event.usage });
        break;
      case 'note':
        this.entries.push({ wall, kind: 'note', text: event.text });
        break;
      case 'closed':
        this.entries.push({ wall, kind: 'lifecycle', what: 'closed' });
        break;
    }
  }

  translatedPcm(): Buffer {
    return Buffer.concat(this.audioChunks);
  }

  /** Final translated text, one line per final segment. */
  translatedText(): string {
    return this.entries
      .filter((e): e is Extract<RecordEntry, { kind: 'text' }> => e.kind === 'text' && e.final)
      .map((e) => e.text.trim())
      .filter((t) => t.length > 0)
      .join('\n');
  }

  notes(): string[] {
    return this.entries.flatMap((e) => (e.kind === 'note' ? [e.text] : []));
  }

  sourceText(): string {
    return this.entries
      .filter((e): e is Extract<RecordEntry, { kind: 'source_text' }> => e.kind === 'source_text' && e.final)
      .map((e) => e.text.trim())
      .filter((t) => t.length > 0)
      .join('\n');
  }
}
