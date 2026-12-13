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
import { GoogleGenAI, Modality, type LiveServerMessage, type Session, type UsageMetadata } from '@google/genai';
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

  constructor(options: GeminiEngineOptions = {}) {
    this.#options = options;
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
    const apiKey = firstEnv(this.credentialEnvVars);
    if (apiKey === undefined) throw new Error(`Gemini: set ${this.credentialEnvVars.join(' or ')}`);
    // Point the Live WebSocket at this environment's outbound proxy, if one is
    // configured: the SDK's ws client is created without an agent option, so it
    // falls back to Node's global agent that this routes through the proxy.
    if (routeGlobalAgentThroughProxy() !== undefined) listener({ type: 'note', text: 'routing the Live WebSocket through the configured HTTPS proxy' });
    // The Live API needs v1beta; SDK >= 3 defaults to v1.
    const ai = new GoogleGenAI({ apiKey, httpOptions: { apiVersion: 'v1beta' } });
    const engineOptions = this.#options;
    // A voice asked for by this session (a listener's choice) wins over the engine's own preset.
    const voiceName = options.voice ?? engineOptions.voiceName;

    const state = {
      session: null as Session | null,
      connecting: null as Promise<Session> | null,
      resumptionHandle: undefined as string | undefined,
      connected: false,
      ended: false,
      /** close() was called: unlike finish(), nothing more may be sent or adopted. */
      disposed: false,
      closedByUs: false,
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

    const connect = (): Promise<Session> =>
      ai.live.connect({
        model: GEMINI_MODEL,
        config: {
          responseModalities: [Modality.AUDIO],
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          translationConfig: { targetLanguageCode: options.target, echoTargetLanguage: engineOptions.echoTargetLanguage ?? false },
          sessionResumption: state.resumptionHandle === undefined ? {} : { handle: state.resumptionHandle },
          ...(voiceName !== undefined ? { speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName } } } } : {}),
          ...(engineOptions.systemInstruction !== undefined ? { systemInstruction: engineOptions.systemInstruction } : {}),
        },
        callbacks: {
          onopen: () => {
            listener({ type: 'open' });
          },
          onmessage: handleMessage,
          onerror: (e: unknown) => {
            state.lastError = describeError(e);
            listener({ type: 'error', message: describeError(e) });
          },
          onclose: (e) => {
            state.lastCloseCode = e.code;
            state.lastCloseReason = e.reason;
            if (state.closedByUs) return;
            listener({ type: 'drop', reason: `closed by server (${String(e.code)} ${e.reason || 'no reason'})` });
            // Reconnect only once the first connection has succeeded; a close
            // during the initial handshake is surfaced to the connect timeout.
            if (state.connected && !state.ended) void reconnect('close');
          },
        },
      });

    const reconnect = async (why: string): Promise<void> => {
      if (state.connecting || state.ended) return;
      const old = state.session;
      state.session = null;
      state.closedByUs = true;
      try {
        old?.close();
      } catch {
        /* ignore */
      }
      state.closedByUs = false;
      state.connecting = connect();
      try {
        state.session = await state.connecting;
        // Closed (not just finished) while reconnecting: drop the new socket
        // instead of adopting it. finish() still wants the replay below.
        if (state.disposed) {
          state.closedByUs = true;
          state.session.close();
          state.session = null;
          return;
        }
        state.reconnects++;
        listener({ type: 'reconnect' });
        listener({ type: 'note', text: `reconnected after ${why} (${state.resumptionHandle ? 'with' : 'without'} resumption handle)` });
        for (const chunk of state.pendingChunks) sendChunk(state.session, chunk);
        state.pendingChunks = [];
      } catch (err) {
        listener({ type: 'error', message: `reconnect failed: ${String(err)}` });
      } finally {
        state.connecting = null;
      }
    };

    const sendChunk = (session: Session, chunk: Buffer): void => {
      session.sendRealtimeInput({ audio: { data: chunk.toString('base64'), mimeType: 'audio/pcm;rate=16000' } });
    };

    const connecting = connect();
    state.connecting = connecting;
    try {
      state.session = await withTimeout(
        connecting,
        CONNECT_TIMEOUT_MS,
        () =>
          new Error(
            `Gemini: WebSocket did not open within ${String(CONNECT_TIMEOUT_MS / 1000)}s` +
              (state.lastCloseCode !== undefined
                ? ` (last close ${String(state.lastCloseCode)} ${state.lastCloseReason ?? ''})`
                : state.lastError !== undefined
                  ? ` (last error: ${state.lastError})`
                  : ' — no open and no error (check the proxy and the API key)'),
          ),
      );
    } catch (err) {
      state.ended = true;
      void connecting.then(
        (s) => {
          try {
            s.close();
          } catch {
            /* ignore */
          }
        },
        () => undefined,
      );
      throw err;
    } finally {
      state.connecting = null;
    }
    state.connected = true;

    return {
      outputSampleRate: OUTPUT_SAMPLE_RATE,
      sendAudio(pcm) {
        if (state.session) sendChunk(state.session, pcm);
        else state.pendingChunks.push(pcm);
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
        state.closedByUs = true;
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
