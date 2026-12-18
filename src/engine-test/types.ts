/**
 * Engine-agnostic contracts for the live interpretation benchmark.
 *
 * An Engine turns a stream of 16 kHz mono PCM16 source audio into translated
 * speech (PCM) and text for ONE target language per session. The runner feeds
 * audio at real-time speed and records every event with a wall-clock stamp;
 * `metrics.ts` turns that record into numbers. Nothing here knows about a
 * specific provider, so the measuring code can be unit-tested with a mock.
 */

export type LanguageCode = string; // BCP-47-ish short code as used on the CLI: nb, en, ro, ru

export type SupportStatus = 'yes' | 'no' | 'unknown';

export interface LanguageSupport {
  readonly code: LanguageCode;
  readonly asInput: SupportStatus;
  readonly asOutput: SupportStatus;
  /** Free-text qualification, e.g. the provider's own locale id or a caveat. */
  readonly note?: string;
}

export interface EngineSupportReport {
  readonly engineId: string;
  readonly engineLabel: string;
  readonly languages: readonly LanguageSupport[];
  readonly sourceAutoDetect: SupportStatus;
  readonly midSessionSwitch: SupportStatus;
  /** What happens when the target equals the spoken language (from the docs). */
  readonly sameLanguageBehaviour: string;
  readonly docsUrls: readonly string[];
  readonly notes: readonly string[];
}

export interface SessionOptions {
  readonly target: LanguageCode;
  /** Source languages the speaker may use; engines that need candidates use these. */
  readonly sourceCandidates: readonly LanguageCode[];
  /** A preset voice for the translated speech; engines without voices ignore it. */
  readonly voice?: string;
  /**
   * Context for the translation (the church's religious context and glossary),
   * sent as the system instruction by engines that take one. Fixed for the
   * session's life, reconnects included.
   */
  readonly instructions?: string;
}

export type SessionEvent =
  | { readonly type: 'open' }
  | { readonly type: 'audio'; readonly pcm: Buffer; readonly sampleRate: number }
  | { readonly type: 'text'; readonly text: string; readonly final: boolean }
  | { readonly type: 'source_text'; readonly text: string; readonly final: boolean }
  | { readonly type: 'language'; readonly code: string }
  /** The connection dropped; `code` is the WebSocket close code when the server closed it. */
  | { readonly type: 'drop'; readonly reason: string; readonly code?: number }
  | { readonly type: 'reconnect' }
  /**
   * Something went wrong. `reconnectFailures` is set when the engine has been
   * trying to reconnect for a while without success (it keeps trying): the team
   * should be told this language is not translating right now.
   */
  | { readonly type: 'error'; readonly message: string; readonly reconnectFailures?: number }
  | { readonly type: 'usage'; readonly usage: TokenUsage }
  | { readonly type: 'note'; readonly text: string }
  | { readonly type: 'closed' };

/** Token counts as reported by a provider (cumulative or per response, see engine). */
export interface TokenUsage {
  readonly inputAudioTokens?: number;
  readonly inputTextTokens?: number;
  readonly outputAudioTokens?: number;
  readonly outputTextTokens?: number;
}

/** What one hour-of-source session consumed, scaled by the runner to one hour. */
export interface UsageStats {
  readonly sourceAudioSeconds: number;
  readonly outputAudioSeconds: number;
  readonly outputTextChars: number;
  readonly tokens: TokenUsage;
}

export type SessionListener = (event: SessionEvent) => void;

export interface EngineSession {
  /** Sample rate of the PCM16 mono audio delivered in 'audio' events. */
  readonly outputSampleRate: number;
  sendAudio(pcm16kMono: Buffer): void;
  /** Signals end of the source audio; resolves when the engine has flushed. */
  finish(): Promise<void>;
  close(): Promise<void>;
}

export interface Engine {
  readonly id: string;
  readonly label: string;
  /** Static capability table, taken from the provider's documentation. */
  support(targets: readonly LanguageCode[], inputs: readonly LanguageCode[]): EngineSupportReport;
  /** True when the credentials this engine needs are present in the environment. */
  hasCredentials(): boolean;
  /** Names of the env vars the engine reads; printed when credentials are missing. */
  readonly credentialEnvVars: readonly string[];
  openSession(options: SessionOptions, listener: SessionListener): Promise<EngineSession>;
  /** Published list prices used for the cost estimate. */
  readonly pricing: EnginePricing;
  /** Estimated cost of one hour of source audio, from `pricing` and the measured usage of a run. */
  estimateCostPerHour(usage: UsageStats): CostEstimate;
}

export interface EnginePricing {
  readonly currency: 'USD';
  readonly sourceUrl: string;
  readonly asOf: string;
  /** Engine-specific line items; the estimate explains itself through these. */
  readonly items: readonly PricingItem[];
}

export interface PricingItem {
  readonly label: string;
  readonly unit: string;
  readonly unitPriceUsd: number;
}

export interface CostEstimate {
  readonly usdPerHour: number;
  readonly lines: readonly { readonly label: string; readonly usd: number; readonly detail: string }[];
}

export const INPUT_SAMPLE_RATE = 16_000;
