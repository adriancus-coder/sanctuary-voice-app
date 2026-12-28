/**
 * Google Gemini 4 Live Translate over the Gemini Live API (`@google/genai`).
 *
 * Verified against Google's documentation on 2026-12-07:
 *  - Model card:      https://ai.google.dev/gemini-api/docs/models/gemini-4-live-translate
 *  - Live Translate:  https://ai.google.dev/gemini-api/docs/live-api/live-translate
 *  - Live API:        https://ai.google.dev/gemini-api/docs/live-api/capabilities
 *  - Sessions:        https://ai.google.dev/gemini-api/docs/live-api/session-management
 *  - Pricing:         https://ai.google.dev/gemini-api/docs/pricing
 *
 * Key facts used here: input is raw 16-bit PCM at 16 kHz sent with
 * `sendRealtimeInput({ audio: { data, mimeType: 'audio/pcm;rate=16000' } })`
 * in ~100 ms chunks; output is raw 16-bit PCM at 24 kHz in
 * `serverContent.modelTurn.parts[].inlineData.data` (base64); translation is
 * switched on with `translationConfig.targetLanguageCode`; the source language
 * is detected automatically (there is no source-language field);
 * `echoTargetLanguage: false` makes the model stay silent when the speech is
 * already in the target language. Billing: 25 tokens per second of audio,
 * $3.50 per 1M input audio tokens, $21.00 per 1M output audio tokens.
 */
import { isBillingRefusal } from '../billing.ts';
import { GoogleGenAI, Modality, type LiveConnectParameters, type LiveServerMessage, type Session, type UsageMetadata } from '@google/genai';
import { firstEnv } from '../../lib/env.ts';
import { routeGlobalAgentThroughProxy } from '../proxy.ts';
import { CONNECT_TIMEOUT_MS, withTimeout } from '../timeout.ts';
import type { CostEstimate, Engine, EngineSession, EngineSupportReport, LanguageCode, LanguageSupport, SessionListener, SessionOptions, TokenUsage, UsageStats } from '../types.ts';

export const GEMINI_MODEL = 'gemini-4-live-translate';
const OUTPUT_SAMPLE_RATE = 24_000;
const AUDIO_TOKENS_PER_SECOND = 25;
const USD_PER_M_INPUT_AUDIO_TOKENS = 3.5;
const USD_PER_M_OUTPUT_AUDIO_TOKENS = 21.0;
/** How long the session must be quiet after audioStreamEnd before finish() resolves. */
const QUIET_AFTER_END_MS = 3000;
/**
 * Microphone audio kept while the connection is being re-established, sent
 * once it is back. Older audio is dropped: replaying more would only add delay
 * (and a long outage would otherwise fill the server's memory, ~115 MB an hour
 * per language).
 */
export const MAX_PENDING_AUDIO_MS = 3000;
const INPUT_BYTES_PER_MS = (16_000 * 2) / 1000;
/** Waits between reconnect attempts: doubling from `baseMs` up to `maxMs`, each varied by ±`jitter`. */
export const DEFAULT_RECONNECT_BACKOFF = { baseMs: 1000, maxMs: 30_000, jitter: 0.2 } as const;
/** After this many failed reconnect attempts in a row (and every 10 after), the team is warned. */
export const RECONNECT_WARN_AFTER = 3;

/** The parts of a Live session this adapter uses. */
export type LiveSession = Pick<Session, 'sendRealtimeInput' | 'close'>;

/** Languages from the Live Translate supported-languages table (subset relevant here). */
const LIVE_TRANSLATE_LANGUAGES: Record<string, string> = {
  nb: 'Norwegian (listed as "no, nb")',
  no: 'Norwegian (listed as "no, nb")',
  en: 'English',
  ro: 'Romanian',
  ru: 'Russian',
};

export interface GeminiEngineOptions {
  /** Optional preset voice name; when omitted the model replicates the speaker's voice. */
  readonly voiceName?: string;
  readonly echoTargetLanguage?: boolean;
  readonly systemInstruction?: string;
  /**
   * Ask the Live API to compress the context, so a session is not ended at the
   * documented 15-minute limit for audio-only sessions. On by default; if the
   * server refuses the setting, it is dropped for later connections.
   */
  readonly contextCompression?: boolean;
  /** Test seams: the Live connection, the key, the reconnect waits and the clock they use. */
  readonly connectLive?: (params: LiveConnectParameters) => Promise<LiveSession>;
  readonly apiKey?: string;
  readonly reconnectBackoff?: { readonly baseMs: number; readonly maxMs: number; readonly jitter: number };
  readonly sleep?: (ms: number) => Promise<void>;
  readonly random?: () => number;
  readonly connectTimeoutMs?: number;
}

/** The wait before reconnect attempt `attempt` (1-based). */
export function reconnectDelayMs(attempt: number, backoff: { baseMs: number; maxMs: number; jitter: number }, random: () => number): number {
  const plain = Math.min(backoff.maxMs, backoff.baseMs * 2 ** Math.max(0, attempt - 1));
  return Math.round(plain * (1 - backoff.jitter + 2 * backoff.jitter * random()));
}

/** The server turned the session down because of the compression setting (an unknown or invalid field). */
function refusedCompression(code: number, reason: string): boolean {
  return /context.?window|compression/i.test(reason) || (code === 1007 && /unknown|invalid|not supported/i.test(reason));
}

/**
 * The server turned the session down because of the system instruction: it
 * says so, or it refused an unspecified field once compression is already off.
 */
function refusedInstruction(code: number, reason: string, compressionOn: boolean): boolean {
  return /system.?instruction/i.test(reason) || (!compressionOn && code === 1007 && /unknown|invalid|not supported/i.test(reason));
}

export class GeminiLiveTranslateEngine implements Engine {
  readonly id = 'gemini';
  readonly label = `Google Gemini 4 Live Translate (${GEMINI_MODEL})`;
  readonly credentialEnvVars = ['GEMINI_API_KEY', 'GOOGLE_API_KEY'] as const;
  readonly pricing = {
    currency: 'USD',
    sourceUrl: 'https://ai.google.dev/gemini-api/docs/pricing',
    asOf: '2026-12-07',
    items: [
      { label: 'Audio input tokens', unit: '1M tokens (25 tokens per second of audio)', unitPriceUsd: USD_PER_M_INPUT_AUDIO_TOKENS },
      { label: 'Audio output tokens', unit: '1M tokens (25 tokens per second of audio)', unitPriceUsd: USD_PER_M_OUTPUT_AUDIO_TOKENS },
    ],
  } as const;
  readonly #options: GeminiEngineOptions;
  /** Cleared for the rest of this engine's life once the server refuses context compression. */
  #compression: boolean;
  /**
   * Cleared for the rest of this engine's life once the server refuses a
   * system instruction. Google documents the Live Translate models as taking
   * no instructions; one report says the field is accepted and ignored. Sent
   * anyway, so the glossary works the day the model honours it, and dropped
   * if it ever breaks the connection.
   */
  #instructions = true;

  constructor(options: GeminiEngineOptions = {}) {
    this.#options = options;
    this.#compression = options.contextCompression ?? true;
  }

  hasCredentials(): boolean {
    return firstEnv(this.credentialEnvVars) !== undefined;
  }

  support(targets: readonly LanguageCode[], inputs: readonly LanguageCode[]): EngineSupportReport {
    const codes = [...new Set([...targets, ...inputs])];
    const languages: LanguageSupport[] = codes.map((code) => {
      const name = LIVE_TRANSLATE_LANGUAGES[code];
      return name === undefined
        ? { code, asInput: 'unknown', asOutput: 'unknown', note: 'not checked against the Live Translate table' }
        : { code, asInput: 'yes', asOutput: 'yes', note: `${name}; any listed language to any other (70+ languages, 4,900+ pairs)` };
    });
    return {
      engineId: this.id,
      engineLabel: this.label,
      languages,
      sourceAutoDetect: 'yes',
      midSessionSwitch: 'yes',
      sameLanguageBehaviour:
        'Configurable: echoTargetLanguage=false (used here) makes the model stay silent when the speech is already in the target language; true makes it repeat the input.',
      docsUrls: [
        'https://ai.google.dev/gemini-api/docs/models/gemini-4-live-translate',
        'https://ai.google.dev/gemini-api/docs/live-api/live-translate',
        'https://ai.google.dev/gemini-api/docs/pricing',
      ],
      notes: [
        'No source-language parameter exists; the input language is detected automatically and reported in inputTranscription.languageCode.',
        'Docs warn that detection "struggles with heavy accents, similar languages ... or rapid language switches" (said to affect the input transcript, not the translation).',
        'Audio-only sessions are limited to 15 min without context compression and connections to ~10 min; the client reconnects with a session-resumption handle on GoAway/close.',
        'Output audio is 24 kHz PCM. Voice: instant voice replication unless a preset voiceName is given.',
      ],
    };
  }

  estimateCostPerHour(usage: UsageStats): CostEstimate {
    const inputTokens = usage.sourceAudioSeconds * AUDIO_TOKENS_PER_SECOND;
    const outputTokens = usage.outputAudioSeconds * AUDIO_TOKENS_PER_SECOND;
    const inputUsd = (inputTokens / 1_000_000) * USD_PER_M_INPUT_AUDIO_TOKENS;
    const outputUsd = (outputTokens / 1_000_000) * USD_PER_M_OUTPUT_AUDIO_TOKENS;
    const lines = [
      { label: 'Audio input', usd: inputUsd, detail: `${usage.sourceAudioSeconds.toFixed(0)} s × 25 tok/s = ${inputTokens.toFixed(0)} tok × $${String(USD_PER_M_INPUT_AUDIO_TOKENS)}/M` },
      { label: 'Audio output', usd: outputUsd, detail: `${usage.outputAudioSeconds.toFixed(0)} s × 25 tok/s = ${outputTokens.toFixed(0)} tok × $${String(USD_PER_M_OUTPUT_AUDIO_TOKENS)}/M` },
    ];
    const t = usage.tokens;
    if (t.inputAudioTokens !== undefined || t.outputAudioTokens !== undefined) {
      const reportedUsd = ((t.inputAudioTokens ?? 0) / 1_000_000) * USD_PER_M_INPUT_AUDIO_TOKENS + ((t.outputAudioTokens ?? 0) / 1_000_000) * USD_PER_M_OUTPUT_AUDIO_TOKENS;
      lines.push({ label: 'Cross-check from reported usageMetadata (not added)', usd: 0, detail: `in ${String(Math.round(t.inputAudioTokens ?? 0))} / out ${String(Math.round(t.outputAudioTokens ?? 0))} audio tokens ≈ $${reportedUsd.toFixed(2)}/h` });
    }
    return { usdPerHour: inputUsd + outputUsd, lines };
  }

  async openSession(options: SessionOptions, listener: SessionListener): Promise<EngineSession> {
    const engineOptions = this.#options;
    let connectLive = engineOptions.connectLive;
    if (connectLive === undefined) {
      const apiKey = engineOptions.apiKey ?? firstEnv(this.credentialEnvVars);
      if (apiKey === undefined) throw new Error(`Gemini: set ${this.credentialEnvVars.join(' or ')}`);
      // Point the Live WebSocket at this environment's outbound proxy, if one is
      // configured: the SDK's ws client is created without an agent option, so it
      // falls back to Node's global agent that this routes through the proxy.
      if (routeGlobalAgentThroughProxy() !== undefined) listener({ type: 'note', text: 'routing the Live WebSocket through the configured HTTPS proxy' });
      // The Live API needs v1beta; SDK >= 3 defaults to v1.
      const ai = new GoogleGenAI({ apiKey, httpOptions: { apiVersion: 'v1beta' } });
      connectLive = (params) => ai.live.connect(params);
    }
    const backoff = engineOptions.reconnectBackoff ?? DEFAULT_RECONNECT_BACKOFF;
    const sleep = engineOptions.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms).unref()));
    const random = engineOptions.random ?? Math.random;
    const connectTimeoutMs = engineOptions.connectTimeoutMs ?? CONNECT_TIMEOUT_MS;
    // A voice asked for by this session (a listener's choice) wins over the engine's own preset.
    const voiceName = options.voice ?? engineOptions.voiceName;
    // The session's own context (the church's glossary) wins over the engine's fixed one.
    const systemInstruction = options.instructions ?? engineOptions.systemInstruction;

    /** One WebSocket: its close is acted on only while it is the current one and we did not close it. */
    interface Link {
      closedByUs: boolean;
    }
    const state = {
      session: null as LiveSession | null,
      connecting: null as Promise<LiveSession> | null,
      link: null as Link | null,
      reconnecting: false,
      pendingBytes: 0,
      droppedPendingMs: 0,
      resumptionHandle: undefined as string | undefined,
      connected: false,
      ended: false,
      /** close() was called: unlike finish(), nothing more may be sent or adopted. */
      disposed: false,
      lastMessageAt: performance.now(),
      pendingChunks: [] as Buffer[],
      outputTurn: '',
      inputTurn: '',
      reconnects: 0,
      lastCloseCode: undefined as number | undefined,
      lastCloseReason: undefined as string | undefined,
      lastError: undefined as string | undefined,
    };

    const handleMessage = (message: LiveServerMessage): void => {
      state.lastMessageAt = performance.now();
      if (message.sessionResumptionUpdate?.resumable && message.sessionResumptionUpdate.newHandle) {
        state.resumptionHandle = message.sessionResumptionUpdate.newHandle;
      }
      if (message.goAway) {
        listener({ type: 'note', text: `goAway received, timeLeft=${message.goAway.timeLeft ?? '?'}; reconnecting` });
        void reconnect('goAway');
      }
      if (message.usageMetadata) listener({ type: 'usage', usage: toTokenUsage(message.usageMetadata) });
      const content = message.serverContent;
      if (!content) return;
      if (content.inputTranscription) {
        const t = content.inputTranscription;
        if (t.languageCode) listener({ type: 'language', code: t.languageCode });
        if (t.text) {
          state.inputTurn += t.text;
          listener({ type: 'source_text', text: t.text, final: false });
        }
        if (t.finished && state.inputTurn.trim()) {
          listener({ type: 'source_text', text: state.inputTurn, final: true });
          state.inputTurn = '';
        }
      }
      if (content.outputTranscription?.text) {
        state.outputTurn += content.outputTranscription.text;
        listener({ type: 'text', text: content.outputTranscription.text, final: false });
      }
      for (const part of content.modelTurn?.parts ?? []) {
        if (part.inlineData?.data) {
          listener({ type: 'audio', pcm: Buffer.from(part.inlineData.data, 'base64'), sampleRate: OUTPUT_SAMPLE_RATE });
        }
      }
      if (content.interrupted) listener({ type: 'note', text: 'model generation interrupted by new input' });
      if (content.turnComplete) {
        if (state.outputTurn.trim()) listener({ type: 'text', text: state.outputTurn, final: true });
        state.outputTurn = '';
        if (state.inputTurn.trim()) {
          listener({ type: 'source_text', text: state.inputTurn, final: true });
          state.inputTurn = '';
        }
      }
    };

    /** Opens one WebSocket; the returned link marks it as ours to close. */
    const connect = (): { link: Link; session: Promise<LiveSession> } => {
      const link: Link = { closedByUs: false };
      state.link = link;
      const session = connectLive({
        model: GEMINI_MODEL,
        config: {
          responseModalities: [Modality.AUDIO],
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          translationConfig: { targetLanguageCode: options.target, echoTargetLanguage: engineOptions.echoTargetLanguage ?? false },
          sessionResumption: state.resumptionHandle === undefined ? {} : { handle: state.resumptionHandle },
          // Without it an audio-only session ends after 15 minutes; a service lasts hours.
          ...(this.#compression ? { contextWindowCompression: { slidingWindow: {} } } : {}),
          ...(voiceName !== undefined ? { speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName } } } } : {}),
          ...(systemInstruction !== undefined && this.#instructions ? { systemInstruction } : {}),
        },
        callbacks: {
          onopen: () => {
            listener({ type: 'open' });
          },
          onmessage: (message: LiveServerMessage) => {
            if (state.link === link) handleMessage(message);
          },
          onerror: (e: unknown) => {
            if (state.link !== link || link.closedByUs) return;
            state.lastError = describeError(e);
            listener({ type: 'error', message: describeError(e) });
          },
          onclose: (e) => {
            state.lastCloseCode = e.code;
            state.lastCloseReason = e.reason;
            // A socket we replaced or closed ourselves: its late close means nothing.
            if (link.closedByUs || state.link !== link) return;
            if (systemInstruction !== undefined && this.#instructions && refusedInstruction(e.code, e.reason, this.#compression)) {
              this.#instructions = false;
              listener({ type: 'note', text: `the server refused the system instruction (${String(e.code)} ${e.reason}); connecting without the glossary` });
            } else if (this.#compression && refusedCompression(e.code, e.reason)) {
              this.#compression = false;
              listener({ type: 'note', text: `the server refused context compression (${String(e.code)} ${e.reason}); connecting without it` });
            }
            listener({ type: 'drop', reason: `closed by server (${String(e.code)} ${e.reason || 'no reason'})`, code: e.code });
            // Reconnect only once the first connection has succeeded; a close
            // during the initial handshake is surfaced to the connect timeout.
            // A refusal over billing is not retried: only a person can put it right.
            if (state.connected && !state.ended && !isBillingRefusal(e.reason)) void reconnect('close');
          },
        },
      });
      return { link, session };
    };

    // Read through functions: both change while a reconnect awaits.
    const disposed = (): boolean => state.disposed;
    const ended = (): boolean => state.ended;

    /** Closes a socket that is no longer wanted, now or once it opens, without acting on its close. */
    const discard = (link: Link, session: Promise<LiveSession>): void => {
      link.closedByUs = true;
      void session.then(
        (s) => {
          try {
            s.close();
          } catch {
            /* ignore */
          }
        },
        () => undefined,
      );
    };

    /**
     * Re-establishes the connection after a drop or a goAway. It does not give
     * up while the session is open: attempts follow with growing, jittered waits
     * (1 s, 2 s, 4 s … 30 s), each bounded by the connect timeout, and the team
     * is warned after a few failures. Meanwhile the last few seconds of
     * microphone audio are kept and sent once the connection is back.
     */
    const reconnect = async (why: string): Promise<void> => {
      if (state.reconnecting || state.ended) return;
      state.reconnecting = true;
      const old = state.session;
      state.session = null;
      if (state.link) state.link.closedByUs = true;
      try {
        old?.close();
      } catch {
        /* ignore */
      }
      try {
        for (let attempt = 1; !disposed(); attempt++) {
          const { link, session } = connect();
          state.connecting = session;
          try {
            const opened = await withTimeout(session, connectTimeoutMs, () => new Error(`did not open within ${String(connectTimeoutMs / 1000)}s`));
            // Closed (not just finished) while reconnecting: drop the new socket
            // instead of adopting it. finish() still wants the replay below.
            if (disposed()) {
              discard(link, session);
              return;
            }
            state.session = opened;
            state.reconnects++;
            listener({ type: 'reconnect' });
            listener({ type: 'note', text: `reconnected after ${why} on attempt ${String(attempt)} (${state.resumptionHandle ? 'with' : 'without'} resumption handle)` });
            if (state.droppedPendingMs > 0) listener({ type: 'note', text: `dropped ${String(Math.round(state.droppedPendingMs))} ms of microphone audio while disconnected` });
            for (const chunk of state.pendingChunks) sendChunk(opened, chunk);
            state.pendingChunks = [];
            state.pendingBytes = 0;
            state.droppedPendingMs = 0;
            return;
          } catch (err) {
            discard(link, session);
            if (disposed()) return;
            listener({ type: 'note', text: `reconnect attempt ${String(attempt)} failed: ${err instanceof Error ? err.message : String(err)}` });
            if (attempt === RECONNECT_WARN_AFTER || (attempt > RECONNECT_WARN_AFTER && (attempt - RECONNECT_WARN_AFTER) % 10 === 0)) {
              listener({ type: 'error', message: `still not reconnected after ${String(attempt)} attempts; trying again`, reconnectFailures: attempt });
            }
            const refusal = err instanceof Error ? err.message : String(err);
            if (isBillingRefusal(refusal)) {
              listener({ type: 'drop', reason: refusal });
              return;
            }
            // finish() was called and nothing came back: there is nothing left to send.
            if (ended()) return;
          } finally {
            state.connecting = null;
          }
          await sleep(reconnectDelayMs(attempt, backoff, random));
        }
      } finally {
        state.reconnecting = false;
      }
    };

    const sendChunk = (session: LiveSession, chunk: Buffer): void => {
      session.sendRealtimeInput({ audio: { data: chunk.toString('base64'), mimeType: 'audio/pcm;rate=16000' } });
    };

    const first = connect();
    const connecting = first.session;
    state.connecting = connecting;
    try {
      state.session = await withTimeout(
        connecting,
        connectTimeoutMs,
        () =>
          new Error(
            `Gemini: WebSocket did not open within ${String(connectTimeoutMs / 1000)}s` +
              (state.lastCloseCode !== undefined
                ? ` (last close ${String(state.lastCloseCode)} ${state.lastCloseReason ?? ''})`
                : state.lastError !== undefined
                  ? ` (last error: ${state.lastError})`
                  : ' — no open and no error (check the proxy and the API key)'),
          ),
      );
    } catch (err) {
      state.ended = true;
      discard(first.link, connecting);
      throw err;
    } finally {
      state.connecting = null;
    }
    state.connected = true;

    return {
      outputSampleRate: OUTPUT_SAMPLE_RATE,
      sendAudio(pcm) {
        if (state.session) {
          sendChunk(state.session, pcm);
          return;
        }
        state.pendingChunks.push(pcm);
        state.pendingBytes += pcm.length;
        // Keep only the last few seconds; the oldest audio goes first.
        while (state.pendingBytes > MAX_PENDING_AUDIO_MS * INPUT_BYTES_PER_MS && state.pendingChunks.length > 1) {
          const dropped = state.pendingChunks.shift();
          const bytes = dropped?.length ?? 0;
          state.pendingBytes -= bytes;
          state.droppedPendingMs += bytes / INPUT_BYTES_PER_MS;
        }
      },
      async finish() {
        state.ended = true;
        // A reconnect in flight still holds the last chunks: let it land and
        // replay them before the end of the stream is signalled.
        if (state.connecting) await state.connecting.then(() => undefined, () => undefined);
        await Promise.resolve();
        state.session?.sendRealtimeInput({ audioStreamEnd: true });
        // Wait until the model has been quiet for a while (the runner bounds this).
        for (;;) {
          const quietFor = performance.now() - state.lastMessageAt;
          if (quietFor >= QUIET_AFTER_END_MS) return;
          await new Promise((r) => setTimeout(r, QUIET_AFTER_END_MS - quietFor));
        }
      },
      close() {
        state.ended = true;
        state.disposed = true;
        if (state.link) state.link.closedByUs = true;
        state.session?.close();
        listener({ type: 'closed' });
        return Promise.resolve();
      },
    };
  }
}

function describeError(e: unknown): string {
  if (typeof e === 'object' && e !== null && 'message' in e && typeof e.message === 'string' && e.message.length > 0) return e.message;
  return 'websocket error';
}

function toTokenUsage(u: UsageMetadata): TokenUsage {
  const pick = (details: UsageMetadata['promptTokensDetails'], modality: string): number | undefined => {
    const hit = details?.find((d) => String(d.modality) === modality);
    return hit?.tokenCount;
  };
  const out: { -readonly [K in keyof TokenUsage]: TokenUsage[K] } = {};
  const ia = pick(u.promptTokensDetails, 'AUDIO');
  const it = pick(u.promptTokensDetails, 'TEXT');
  const oa = pick(u.responseTokensDetails, 'AUDIO');
  const ot = pick(u.responseTokensDetails, 'TEXT');
  if (ia !== undefined) out.inputAudioTokens = ia;
  if (it !== undefined) out.inputTextTokens = it;
  if (oa !== undefined) out.outputAudioTokens = oa;
  if (ot !== undefined) out.outputTextTokens = ot;
  return out;
}
