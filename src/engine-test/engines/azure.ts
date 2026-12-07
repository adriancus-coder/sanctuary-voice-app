/**
 * Azure AI Speech "Live Interpreter" (real-time speech translation with
 * open-range language identification and synthesized output), via the
 * Speech SDK for JavaScript (`microsoft-cognitiveservices-speech-sdk`).
 *
 * Verified against Microsoft Learn on 2026-12-07:
 *  - Overview:   https://learn.microsoft.com/azure/ai-services/speech-service/speech-translation
 *  - How-to:     https://learn.microsoft.com/azure/ai-services/speech-service/how-to-use-live-interpreter?pivots=programming-language-javascript
 *  - Languages:  https://learn.microsoft.com/azure/ai-services/speech-service/language-support?tabs=speech-translation
 *  - Regions:    https://learn.microsoft.com/azure/ai-services/speech-service/regions
 *  - Pricing:    https://azure.microsoft.com/pricing/details/cognitive-services/speech-services/
 *
 * Key facts used here: Live Interpreter needs the universal v2 endpoint
 * (`wss://<resource>.cognitiveservices.azure.com/stt/speech/universal/v2` or
 * `wss://<region>.stt.speech.microsoft.com/speech/universal/v2`) created with
 * `SpeechTranslationConfig.fromEndpoint`, `AutoDetectSourceLanguageConfig.fromOpenRange()`
 * (no candidate list; language can switch mid-session), ONE target language
 * per recognizer when synthesis is used (event-based synthesis "works only
 * with a single translation"), and a `voiceName` in the target language
 * (prebuilt neural voice here; "personal-voice" needs separate access).
 * Synthesized audio arrives in the `synthesizing` event; a 0-byte result marks
 * the end of one synthesis. The LLM-based variant is selected by appending
 * `setfeature=llm` to the endpoint. Pricing (Live Interpreter SKU): input audio
 * $1.00 per audio hour, output audio (standard voice) $1.50 per audio hour
 * (text output included), text-only output $10 per 1M characters.
 */
import * as sdk from 'microsoft-cognitiveservices-speech-sdk';
import { firstEnv, optionalEnv } from '../../lib/env.ts';
import { resamplePcm16 } from '../audio.ts';
import { proxyHostPort } from '../proxy.ts';
import { CONNECT_TIMEOUT_MS, withTimeout } from '../timeout.ts';
import type { CostEstimate, Engine, EngineSession, EngineSupportReport, LanguageCode, LanguageSupport, SessionListener, SessionOptions, UsageStats } from '../types.ts';
import { INPUT_SAMPLE_RATE } from '../types.ts';

const OUTPUT_SAMPLE_RATE = 16_000;
const USD_PER_INPUT_AUDIO_HOUR = 1.0;
const USD_PER_OUTPUT_AUDIO_HOUR_STANDARD_VOICE = 1.5;
const USD_PER_M_OUTPUT_TEXT_CHARS = 10.0;

/** Default prebuilt neural voices per target (from the TTS language table). */
export const AZURE_DEFAULT_VOICES: Record<string, string> = {
  nb: 'nb-NO-PernilleNeural',
  en: 'en-US-AvaMultilingualNeural',
  ro: 'ro-RO-AlinaNeural',
  ru: 'ru-RU-SvetlanaNeural',
};

interface AzureLanguageFacts {
  readonly sttLocale: string;
  readonly llmSource: boolean;
  readonly llmTarget: boolean;
}

/** From the language-support page (speech-to-text + LID + translate-to-text tables). */
const AZURE_LANGUAGES: Record<string, AzureLanguageFacts> = {
  nb: { sttLocale: 'nb-NO', llmSource: true, llmTarget: false },
  en: { sttLocale: 'en-US / en-GB', llmSource: true, llmTarget: true },
  ro: { sttLocale: 'ro-RO', llmSource: false, llmTarget: false },
  ru: { sttLocale: 'ru-RU', llmSource: true, llmTarget: false },
};

export interface AzureEngineOptions {
  /** Use the LLM-based Live Interpreter (`setfeature=llm`). */
  readonly llm?: boolean;
  /** Voice per target language; falls back to AZURE_DEFAULT_VOICES. */
  readonly voices?: Readonly<Record<string, string>>;
}

export class AzureLiveInterpreterEngine implements Engine {
  readonly id = 'azure';
  readonly label = 'Azure AI Speech Live Interpreter';
  readonly credentialEnvVars = ['AZURE_SPEECH_KEY', 'SPEECH_KEY'] as const;
  readonly endpointEnvVars = ['AZURE_SPEECH_ENDPOINT', 'SPEECH_ENDPOINT'] as const;
  readonly regionEnvVars = ['AZURE_SPEECH_REGION', 'SPEECH_REGION'] as const;
  readonly pricing = {
    currency: 'USD',
    sourceUrl: 'https://azure.microsoft.com/pricing/details/cognitive-services/speech-services/',
    asOf: '2026-12-07',
    items: [
      { label: 'Live Interpreter input audio', unit: 'audio hour', unitPriceUsd: USD_PER_INPUT_AUDIO_HOUR },
      { label: 'Live Interpreter output audio, standard voice (text included)', unit: 'audio hour', unitPriceUsd: USD_PER_OUTPUT_AUDIO_HOUR_STANDARD_VOICE },
      { label: 'Live Interpreter output text (when no audio)', unit: '1M characters', unitPriceUsd: USD_PER_M_OUTPUT_TEXT_CHARS },
    ],
  } as const;
  readonly #options: AzureEngineOptions;

  constructor(options: AzureEngineOptions = {}) {
    this.#options = options;
  }

  hasCredentials(): boolean {
    return firstEnv(this.credentialEnvVars) !== undefined && this.endpoint() !== undefined;
  }

  /** The universal v2 endpoint, from an explicit endpoint or built from a region. */
  endpoint(): string | undefined {
    const explicit = firstEnv(this.endpointEnvVars);
    const region = firstEnv(this.regionEnvVars);
    let url: string | undefined;
    if (explicit !== undefined) url = explicit;
    else if (region !== undefined) url = `wss://${region}.stt.speech.microsoft.com/speech/universal/v2`;
    if (url === undefined) return undefined;
    if (this.#options.llm) url += (url.includes('?') ? '&' : '?') + 'setfeature=llm';
    return url;
  }

  support(targets: readonly LanguageCode[], inputs: readonly LanguageCode[]): EngineSupportReport {
    const llm = this.#options.llm ?? false;
    const codes = [...new Set([...targets, ...inputs])];
    const languages: LanguageSupport[] = codes.map((code) => {
      const facts = AZURE_LANGUAGES[code];
      const voice = this.#options.voices?.[code] ?? AZURE_DEFAULT_VOICES[code];
      if (!facts) return { code, asInput: 'unknown', asOutput: 'unknown', note: 'not checked against the language-support tables' };
      if (llm) {
        return {
          code,
          asInput: facts.llmSource ? 'yes' : 'no',
          asOutput: facts.llmTarget ? 'yes' : 'no',
          note: `LLM-based Live Interpreter: source ${facts.llmSource ? '✓' : '✗'}, target ${facts.llmTarget ? '✓' : '✗'} (language-support table)`,
        };
      }
      return { code, asInput: 'yes', asOutput: voice === undefined ? 'unknown' : 'yes', note: `STT+LID ${facts.sttLocale}; text target "${code}"; voice ${voice ?? 'none configured'}` };
    });
    return {
      engineId: this.id,
      engineLabel: this.label + (llm ? ' (LLM-based, setfeature=llm)' : ''),
      languages,
      sourceAutoDetect: 'yes',
      midSessionSwitch: 'yes',
      sameLanguageBehaviour: 'Not stated in the documentation; observed behaviour is reported from the run.',
      docsUrls: [
        'https://learn.microsoft.com/azure/ai-services/speech-service/speech-translation',
        'https://learn.microsoft.com/azure/ai-services/speech-service/how-to-use-live-interpreter?pivots=programming-language-javascript',
        'https://learn.microsoft.com/azure/ai-services/speech-service/language-support?tabs=speech-translation',
        'https://azure.microsoft.com/pricing/details/cognitive-services/speech-services/',
      ],
      notes: [
        'Open-range language identification: "continuously identifies the language being spoken without requiring you to set an input language"; "Handle multiple spoken languages in the same session without restarting."',
        'Event-based synthesis supports a single target per recognizer, so one recognizer (and one billed input stream) is opened per target language.',
        'Regions with Live Interpreter: eastus, japaneast, southeastasia, westeurope, westus2.',
        'Standard variant used unless --azure-llm is given; the LLM-based variant supports only a subset of languages (en as target among nb/en/ro/ru).',
        'Prebuilt neural voices are used; "personal-voice" (voice replication) needs separate access approval.',
      ],
    };
  }

  estimateCostPerHour(usage: UsageStats): CostEstimate {
    const inputUsd = (usage.sourceAudioSeconds / 3600) * USD_PER_INPUT_AUDIO_HOUR;
    const outputUsd = (usage.outputAudioSeconds / 3600) * USD_PER_OUTPUT_AUDIO_HOUR_STANDARD_VOICE;
    const lines = [
      { label: 'Input audio', usd: inputUsd, detail: `${(usage.sourceAudioSeconds / 3600).toFixed(2)} h × $${String(USD_PER_INPUT_AUDIO_HOUR)}/h` },
      { label: 'Output audio (standard voice, text included)', usd: outputUsd, detail: `${(usage.outputAudioSeconds / 3600).toFixed(2)} h × $${String(USD_PER_OUTPUT_AUDIO_HOUR_STANDARD_VOICE)}/h` },
    ];
    if (usage.outputAudioSeconds === 0 && usage.outputTextChars > 0) {
      const textUsd = (usage.outputTextChars / 1_000_000) * USD_PER_M_OUTPUT_TEXT_CHARS;
      lines.push({ label: 'Output text (no audio produced)', usd: textUsd, detail: `${usage.outputTextChars.toFixed(0)} chars × $${String(USD_PER_M_OUTPUT_TEXT_CHARS)}/M` });
      return { usdPerHour: inputUsd + textUsd, lines };
    }
    return { usdPerHour: inputUsd + outputUsd, lines };
  }

  async openSession(options: SessionOptions, listener: SessionListener): Promise<EngineSession> {
    const key = firstEnv(this.credentialEnvVars);
    const endpoint = this.endpoint();
    if (key === undefined || endpoint === undefined) {
      throw new Error(`Azure: set ${this.credentialEnvVars.join(' or ')} and ${this.endpointEnvVars.join(' or ')} (or ${this.regionEnvVars.join(' or ')})`);
    }
    const voice = this.#options.voices?.[options.target] ?? AZURE_DEFAULT_VOICES[options.target] ?? optionalEnv(`AZURE_VOICE_${options.target.toUpperCase()}`);
    if (voice === undefined) throw new Error(`Azure: no voice configured for target ${options.target}`);

    const config = sdk.SpeechTranslationConfig.fromEndpoint(new URL(endpoint), key);
    config.addTargetLanguage(options.target);
    config.voiceName = voice;
    // Route the Speech SDK's WebSocket through this environment's outbound proxy
    // (if one is configured); the SDK does not read HTTPS_PROXY on its own.
    const proxy = proxyHostPort();
    if (proxy !== undefined) {
      config.setProxy(proxy.host, proxy.port);
      listener({ type: 'note', text: 'routing the Speech WebSocket through the configured HTTPS proxy' });
    }
    const autoDetect = sdk.AutoDetectSourceLanguageConfig.fromOpenRange();
    const push = sdk.AudioInputStream.createPushStream(sdk.AudioStreamFormat.getWaveFormatPCM(INPUT_SAMPLE_RATE, 16, 1));
    const audioConfig = sdk.AudioConfig.fromStreamInput(push);
    const recognizer = sdk.TranslationRecognizer.FromConfig(config, autoDetect, audioConfig);

    const state = {
      stopped: false,
      connected: false,
      restarts: 0,
      stoppedResolvers: [] as (() => void)[],
      formatNoted: false,
      lastLanguage: '',
      lastCancel: undefined as string | undefined,
      rejectConnect: undefined as ((err: Error) => void) | undefined,
    };

    const emitAudio = (raw: ArrayBuffer): void => {
      let pcm: Buffer = Buffer.from(raw);
      let rate = OUTPUT_SAMPLE_RATE;
      if (pcm.length >= 44 && pcm.toString('ascii', 0, 4) === 'RIFF' && pcm.toString('ascii', 8, 12) === 'WAVE') {
        rate = pcm.readUInt32LE(24);
        const bits = pcm.readUInt16LE(34);
        const channels = pcm.readUInt16LE(22);
        if (!state.formatNoted) {
          state.formatNoted = true;
          listener({ type: 'note', text: `synthesis audio is RIFF/WAVE ${String(rate)} Hz, ${String(bits)}-bit, ${String(channels)} ch (header stripped)` });
        }
        pcm = pcm.subarray(44);
      } else if (!state.formatNoted) {
        state.formatNoted = true;
        listener({ type: 'note', text: `synthesis audio has no RIFF header; assuming ${String(OUTPUT_SAMPLE_RATE)} Hz 16-bit mono PCM` });
      }
      if (rate !== OUTPUT_SAMPLE_RATE) pcm = resamplePcm16(pcm, rate, OUTPUT_SAMPLE_RATE);
      if (pcm.length > 0) listener({ type: 'audio', pcm, sampleRate: OUTPUT_SAMPLE_RATE });
    };

    const report = (result: sdk.TranslationRecognitionResult, final: boolean): void => {
      if (result.language && result.language !== state.lastLanguage) {
        state.lastLanguage = result.language;
        listener({ type: 'language', code: result.language });
      }
      if (result.text) listener({ type: 'source_text', text: result.text, final });
      const translated = result.translations.get(options.target, '');
      if (translated) listener({ type: 'text', text: translated, final });
    };

    recognizer.recognizing = (_s, e) => {
      report(e.result, false);
    };
    recognizer.recognized = (_s, e) => {
      if (e.result.reason === sdk.ResultReason.TranslatedSpeech) report(e.result, true);
      else if (e.result.reason === sdk.ResultReason.NoMatch) listener({ type: 'note', text: 'NoMatch: speech could not be recognized' });
    };
    recognizer.synthesizing = (_s, e) => {
      if (e.result.reason === sdk.ResultReason.Canceled) {
        listener({ type: 'error', message: 'synthesis canceled by the service' });
        return;
      }
      if (e.result.audio.byteLength > 0) emitAudio(e.result.audio);
    };
    recognizer.canceled = (_s, e) => {
      if (e.reason === sdk.CancellationReason.Error) {
        const message = `canceled: code=${String(e.errorCode)} ${e.errorDetails}`;
        state.lastCancel = message;
        listener({ type: 'error', message });
        listener({ type: 'drop', reason: message });
        // A cancellation before the first successful connect is a connection
        // failure: reject the handshake so the connect timeout need not elapse.
        if (!state.connected) {
          state.rejectConnect?.(new Error(`Azure: ${message}`));
          return;
        }
        if (!state.stopped && state.restarts < 3) {
          state.restarts++;
          recognizer.startContinuousRecognitionAsync(
            () => {
              listener({ type: 'reconnect' });
            },
            (err) => {
              listener({ type: 'error', message: `restart failed: ${err}` });
            },
          );
        }
      } else {
        listener({ type: 'note', text: `canceled: reason=${String(e.reason)}` });
      }
    };
    recognizer.sessionStarted = () => {
      listener({ type: 'open' });
    };
    recognizer.sessionStopped = () => {
      for (const r of state.stoppedResolvers) r();
      state.stoppedResolvers = [];
    };

    const session: EngineSession = {
      outputSampleRate: OUTPUT_SAMPLE_RATE,
      sendAudio(pcm) {
        const copy = new Uint8Array(pcm.byteLength);
        copy.set(pcm);
        push.write(copy.buffer);
      },
      finish() {
        // Closing the push stream signals end of audio; the service finishes the
        // last phrase (and its synthesis) and then stops the session.
        push.close();
        return new Promise<void>((resolve) => {
          state.stoppedResolvers.push(resolve);
        });
      },
      close() {
        state.stopped = true;
        return new Promise<void>((resolve) => {
          recognizer.stopContinuousRecognitionAsync(
            () => {
              recognizer.close();
              listener({ type: 'closed' });
              resolve();
            },
            () => {
              recognizer.close();
              listener({ type: 'closed' });
              resolve();
            },
          );
        });
      },
    };

    const connectPromise = new Promise<EngineSession>((resolve, reject) => {
      state.rejectConnect = reject;
      recognizer.startContinuousRecognitionAsync(
        () => {
          state.connected = true;
          resolve(session);
        },
        (err) => {
          reject(new Error(`Azure: startContinuousRecognitionAsync failed: ${err}`));
        },
      );
    });
    try {
      return await withTimeout(
        connectPromise,
        CONNECT_TIMEOUT_MS,
        () =>
          new Error(
            `Azure: did not connect within ${String(CONNECT_TIMEOUT_MS / 1000)}s` +
              (state.lastCancel !== undefined ? ` (${state.lastCancel})` : ' — no sessionStarted and no cancellation (check the proxy, region/endpoint and key)'),
          ),
      );
    } catch (err) {
      void session.close().catch(() => undefined);
      throw err;
    }
  }
}
