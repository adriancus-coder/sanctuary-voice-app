/**
 * Speech synthesis for short, fixed phrases: the voice cue of a quick signal and
 * (stage 6) the reading of a song section. It is prepared in advance, never on
 * the live path, so a tap plays a cue with no synthesis delay.
 *
 * Verified against Google's current documentation:
 *   - Speech generation: https://aistudio.google.com/docs/speech-generation
 * `gemini-3.8-flash-lite-tts` is the documented low-cost model; the language is
 * detected from the text (there is no language parameter); a unary request
 * returns a WAV file (RIFF header, 24 kHz, mono, 16-bit PCM) as base64 in
 * `output_audio.data`. `store: false` keeps the request out of Google's stored
 * interactions. Only the phrase itself is sent.
 */
import { GoogleGenAI } from '@google/genai';

export interface SpokenPhrase {
  /** A complete WAV file. */
  readonly wav: Buffer;
  readonly durationMs: number;
}

export interface VoiceSynth {
  speak(text: string): Promise<SpokenPhrase>;
}

export const VOICE_MODEL = 'gemini-3.8-flash-lite-tts';
/** One of the documented prebuilt voices; a calm, clear one for announcements. */
export const DEFAULT_VOICE = 'Kore';

/** Reads the duration of a canonical PCM WAV from its header; 0 when it cannot. */
export function wavDurationMs(wav: Buffer): number {
  if (wav.length < 44 || wav.toString('latin1', 0, 4) !== 'RIFF' || wav.toString('latin1', 8, 12) !== 'WAVE') return 0;
  // Walk the chunks: "fmt " carries the byte rate, "data" the payload size.
  let offset = 12;
  let byteRate = 0;
  while (offset + 8 <= wav.length) {
    const id = wav.toString('latin1', offset, offset + 4);
    const size = wav.readUInt32LE(offset + 4);
    if (id === 'fmt ' && offset + 20 <= wav.length) byteRate = wav.readUInt32LE(offset + 16);
    if (id === 'data') {
      const bytes = Math.min(size, wav.length - offset - 8);
      return byteRate > 0 ? Math.round((bytes / byteRate) * 1000) : 0;
    }
    offset += 8 + size + (size % 2);
  }
  return 0;
}

/** Wraps raw 16-bit mono PCM in a WAV header (used by the mock and for headerless replies). */
export function pcmToWav(pcm: Buffer, sampleRate: number): Buffer {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'latin1');
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8, 'latin1');
  header.write('fmt ', 12, 'latin1');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'latin1');
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

export class GeminiVoiceSynth implements VoiceSynth {
  readonly #ai: GoogleGenAI;
  readonly #model: string;
  readonly #voice: string;

  constructor(options: { apiKey: string; model?: string; voice?: string }) {
    this.#ai = new GoogleGenAI({ apiKey: options.apiKey, httpOptions: { apiVersion: 'v1beta' } });
    this.#model = options.model ?? VOICE_MODEL;
    this.#voice = options.voice ?? DEFAULT_VOICE;
  }

  async speak(text: string): Promise<SpokenPhrase> {
    const interaction = await this.#ai.interactions.create({
      model: this.#model,
      input: text,
      response_format: { type: 'audio' },
      generation_config: { speech_config: [{ voice: this.#voice }] },
      store: false,
    });
    const data = interaction.output_audio?.data;
    if (typeof data !== 'string' || data.length === 0) throw new Error('The voice model returned no audio.');
    const bytes = Buffer.from(data, 'base64');
    const wav = bytes.toString('latin1', 0, 4) === 'RIFF' ? bytes : pcmToWav(bytes, 24000);
    return { wav, durationMs: wavDurationMs(wav) };
  }
}

/** A stand-in for tests: 200 ms of silence, and a record of what it was asked to say. */
export class MockVoiceSynth implements VoiceSynth {
  readonly spoken: string[] = [];
  fail = false;
  speak(text: string): Promise<SpokenPhrase> {
    this.spoken.push(text);
    if (this.fail) return Promise.reject(new Error('mock voice failure'));
    const wav = pcmToWav(Buffer.alloc(24000 * 2 * 0.2), 24000);
    return Promise.resolve({ wav, durationMs: wavDurationMs(wav) });
  }
}
