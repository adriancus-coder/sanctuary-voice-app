import type { Clock } from './audio.ts';
import { msToBytes, pcmDurationMs, rms } from './audio.ts';
import type { CostEstimate, Engine, EngineSession, EngineSupportReport, LanguageCode, SessionListener, SessionOptions, UsageStats } from './types.ts';
import { INPUT_SAMPLE_RATE } from './types.ts';

export interface MockEngineOptions {
  readonly clock: Clock;
  /** Delay between a source chunk containing speech and the translated audio for it. */
  readonly delayMs?: number;
  /** Translated audio duration as a fraction of the source speech duration. */
  readonly outputRatio?: number;
  readonly outputSampleRate?: number;
  /** RMS threshold for "this chunk has speech". */
  readonly speechThreshold?: number;
  /** Source-audio offsets (ms) at which to simulate a drop followed by a reconnect. */
  readonly dropAtMs?: readonly number[];
  readonly detectedLanguage?: string;
  readonly perSecondUsd?: number;
}

/**
 * A fake engine used to unit-test the measuring code. For every fed chunk that
 * contains speech it emits, after `delayMs`, a burst of translated silence whose
 * duration is `outputRatio` × the chunk duration, plus a text segment.
 */
export class MockEngine implements Engine {
  readonly id = 'mock';
  readonly label = 'Mock engine';
  readonly credentialEnvVars = [] as const;
  readonly pricing = { currency: 'USD', sourceUrl: 'n/a', asOf: '2026-01-01', items: [{ label: 'flat', unit: 'hour', unitPriceUsd: 1 }] } as const;
  /**
   * Test controls for the opening of a session. `failOpens` makes the next
   * opens reject with that message; `holdOpens` makes them wait until
   * `releaseOpens()` (or `failHeldOpens()`); `opens` records every session asked
   * for, whether it was closed, and `emit` to send it an engine event by hand.
   */
  failOpens: string | null = null;
  holdOpens = false;
  readonly opens: { readonly target: string; readonly instructions: string | undefined; closed: boolean; readonly emit: SessionListener }[] = [];
  #held: { resolve: () => void; reject: (err: Error) => void }[] = [];

  /** Lets every held open go ahead. */
  releaseOpens(): void {
    const held = this.#held;
    this.#held = [];
    for (const h of held) h.resolve();
  }

  /** Makes every held open fail (like a connect timeout). */
  failHeldOpens(message: string): void {
    const held = this.#held;
    this.#held = [];
    for (const h of held) h.reject(new Error(message));
  }

  readonly #o: Required<Omit<MockEngineOptions, 'dropAtMs' | 'detectedLanguage'>> & { dropAtMs: readonly number[] | undefined; detectedLanguage: string | undefined };

  constructor(options: MockEngineOptions) {
    this.#o = {
      clock: options.clock,
      delayMs: options.delayMs ?? 1500,
      outputRatio: options.outputRatio ?? 1,
      outputSampleRate: options.outputSampleRate ?? 24_000,
      speechThreshold: options.speechThreshold ?? 0.015,
      perSecondUsd: options.perSecondUsd ?? 1 / 3600,
      dropAtMs: options.dropAtMs,
      detectedLanguage: options.detectedLanguage,
    };
  }

  support(targets: readonly LanguageCode[], inputs: readonly LanguageCode[]): EngineSupportReport {
    const codes = [...new Set([...targets, ...inputs])];
    return {
      engineId: this.id,
      engineLabel: this.label,
      languages: codes.map((code) => ({ code, asInput: 'yes', asOutput: 'yes' })),
      sourceAutoDetect: 'yes',
      midSessionSwitch: 'yes',
      sameLanguageBehaviour: 'echoes the input',
      docsUrls: [],
      notes: [],
    };
  }

  hasCredentials(): boolean {
    return true;
  }

  estimateCostPerHour(usage: UsageStats): CostEstimate {
    const usd = usage.sourceAudioSeconds * this.#o.perSecondUsd;
    return { usdPerHour: usd, lines: [{ label: 'flat', usd, detail: `${usage.sourceAudioSeconds.toFixed(0)} s × ${String(this.#o.perSecondUsd)}` }] };
  }

  async openSession(options: SessionOptions, listener: SessionListener): Promise<EngineSession> {
    const record = { target: options.target, instructions: options.instructions, closed: false, emit: listener };
    this.opens.push(record);
    if (this.holdOpens) {
      await new Promise<void>((resolve, reject) => {
        this.#held.push({ resolve, reject });
      });
    }
    if (this.failOpens !== null) throw new Error(this.failOpens);
    return this.#open(options, listener, record);
  }

  #open(options: SessionOptions, listener: SessionListener, record: { closed: boolean }): EngineSession {
    const o = this.#o;
    const pendingDrops = [...(o.dropAtMs ?? [])].sort((a, b) => a - b);
    let fedMs = 0;
    let inFlight = 0;
    let closed = false;
    let resolveIdle: (() => void) | null = null;
    let languageSent = false;
    const maybeIdle = (): void => {
      if (inFlight === 0 && resolveIdle) {
        resolveIdle();
        resolveIdle = null;
      }
    };
    const session: EngineSession = {
      outputSampleRate: o.outputSampleRate,
      sendAudio(pcm) {
        const durationMs = pcmDurationMs(pcm.length, INPUT_SAMPLE_RATE);
        const chunkStart = fedMs;
        fedMs += durationMs;
        if (pendingDrops.length > 0 && pendingDrops[0] !== undefined && pendingDrops[0] <= fedMs) {
          pendingDrops.shift();
          listener({ type: 'drop', reason: 'simulated' });
          listener({ type: 'reconnect' });
          return; // audio in this chunk is lost, like a real drop
        }
        if (rms(pcm) < o.speechThreshold) return;
        inFlight++;
        void o.clock.sleep(o.delayMs).then(() => {
          if (!closed) {
            if (!languageSent && o.detectedLanguage !== undefined) {
              languageSent = true;
              listener({ type: 'language', code: o.detectedLanguage });
            }
            const outBytes = msToBytes(durationMs * o.outputRatio, o.outputSampleRate);
            listener({ type: 'audio', pcm: Buffer.alloc(outBytes), sampleRate: o.outputSampleRate });
            listener({ type: 'text', text: `[${options.target}] chunk@${String(chunkStart)}`, final: true });
          }
          inFlight--;
          maybeIdle();
        });
      },
      finish() {
        if (inFlight === 0) return Promise.resolve();
        return new Promise((resolve) => {
          resolveIdle = resolve;
        });
      },
      close() {
        closed = true;
        record.closed = true;
        listener({ type: 'closed' });
        return Promise.resolve();
      },
    };
    listener({ type: 'open' });
    return session;
  }
}
