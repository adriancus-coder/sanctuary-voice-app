import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { INPUT_SAMPLE_RATE } from './types.ts';

/** Decodes any ffmpeg-readable file to 16 kHz mono signed 16-bit little-endian PCM. */
export async function decodeToPcm16k(file: string): Promise<Buffer> {
  const args = ['-v', 'error', '-i', file, '-f', 's16le', '-acodec', 'pcm_s16le', '-ac', '1', '-ar', String(INPUT_SAMPLE_RATE), 'pipe:1'];
  const proc = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
  const chunks: Buffer[] = [];
  let stderr = '';
  proc.stdout.on('data', (c: Buffer) => chunks.push(c));
  proc.stderr.on('data', (c: Buffer) => (stderr += c.toString()));
  const [code] = (await once(proc, 'close')) as [number | null];
  if (code !== 0) throw new Error(`ffmpeg failed (${String(code)}) decoding ${file}: ${stderr.trim()}`);
  return Buffer.concat(chunks);
}

/** Encodes PCM16 mono to MP3 with ffmpeg (used only for the committed listening samples). */
export async function encodePcmToMp3(pcm: Buffer, sampleRate: number, outFile: string): Promise<void> {
  const args = ['-v', 'error', '-y', '-f', 's16le', '-ar', String(sampleRate), '-ac', '1', '-i', 'pipe:0', '-codec:a', 'libmp3lame', '-b:a', '64k', outFile];
  const proc = spawn('ffmpeg', args, { stdio: ['pipe', 'ignore', 'pipe'] });
  let stderr = '';
  proc.stderr.on('data', (c: Buffer) => (stderr += c.toString()));
  proc.stdin.end(pcm);
  const [code] = (await once(proc, 'close')) as [number | null];
  if (code !== 0) throw new Error(`ffmpeg failed (${String(code)}) encoding ${outFile}: ${stderr.trim()}`);
}

export function pcmDurationMs(byteLength: number, sampleRate: number): number {
  return (byteLength / 2 / sampleRate) * 1000;
}

export function msToBytes(ms: number, sampleRate: number): number {
  const samples = Math.round((ms / 1000) * sampleRate);
  return samples * 2;
}

/** Root-mean-square level of a PCM16 buffer, 0..1. */
export function rms(pcm: Buffer): number {
  const n = Math.floor(pcm.length / 2);
  if (n === 0) return 0;
  let acc = 0;
  for (let i = 0; i < n; i++) {
    const s = pcm.readInt16LE(i * 2) / 32768;
    acc += s * s;
  }
  return Math.sqrt(acc / n);
}

export interface SpeechSegment {
  /** Offsets in the source audio, milliseconds. */
  readonly startMs: number;
  readonly endMs: number;
}

export interface VadOptions {
  readonly frameMs?: number;
  /** RMS threshold 0..1 above which a frame counts as speech. */
  readonly threshold?: number;
  /** Silence this long ends a segment. */
  readonly minSilenceMs?: number;
  /** Segments shorter than this are dropped. */
  readonly minSpeechMs?: number;
}

/**
 * Simple energy-based voice activity detection. It is deliberately basic: it
 * only needs to find utterance boundaries in clean speech so the lag metrics
 * have something to align against.
 */
export function detectSpeech(pcm: Buffer, sampleRate: number, options: VadOptions = {}): SpeechSegment[] {
  const frameMs = options.frameMs ?? 20;
  const threshold = options.threshold ?? 0.015;
  const minSilenceMs = options.minSilenceMs ?? 600;
  const minSpeechMs = options.minSpeechMs ?? 200;
  const frameBytes = msToBytes(frameMs, sampleRate);
  const segments: SpeechSegment[] = [];
  let segStart: number | null = null;
  let lastSpeechEnd = 0;
  const frames = Math.floor(pcm.length / frameBytes);
  for (let i = 0; i < frames; i++) {
    const frame = pcm.subarray(i * frameBytes, (i + 1) * frameBytes);
    const t = i * frameMs;
    if (rms(frame) >= threshold) {
      segStart ??= t;
      lastSpeechEnd = t + frameMs;
    } else if (segStart !== null && t - lastSpeechEnd >= minSilenceMs) {
      if (lastSpeechEnd - segStart >= minSpeechMs) segments.push({ startMs: segStart, endMs: lastSpeechEnd });
      segStart = null;
    }
  }
  if (segStart !== null && lastSpeechEnd - segStart >= minSpeechMs) segments.push({ startMs: segStart, endMs: lastSpeechEnd });
  return segments;
}

export interface FeedChunk {
  /** Offset of the chunk start in the source audio, ms. */
  readonly offsetMs: number;
  readonly pcm: Buffer;
}

export interface Clock {
  now(): number;
  /** Resolves after `ms`; resolves early (without throwing) when `signal` aborts. */
  sleep(ms: number, signal?: AbortSignal): Promise<void>;
}

export const realClock: Clock = {
  now: () => performance.now(),
  sleep: async (ms, signal) => {
    try {
      await sleep(ms, undefined, signal === undefined ? {} : { signal });
    } catch (err) {
      if (!(err instanceof Error && err.name === 'AbortError')) throw err;
    }
  },
};

/**
 * Feeds PCM to `onChunk` at real-time speed (or `speed`× real time): chunk k is
 * delivered no earlier than k·chunkMs/speed after start. Returns the wall-clock
 * time (clock.now()) at which feeding started.
 */
export async function feedRealtime(
  pcm: Buffer,
  sampleRate: number,
  onChunk: (chunk: FeedChunk, wallNow: number) => void,
  options: { readonly chunkMs?: number; readonly speed?: number; readonly clock?: Clock } = {},
): Promise<{ startedAt: number; endedAt: number }> {
  const chunkMs = options.chunkMs ?? 100;
  const speed = options.speed ?? 1;
  const clock = options.clock ?? realClock;
  const chunkBytes = msToBytes(chunkMs, sampleRate);
  const startedAt = clock.now();
  let offset = 0;
  let k = 0;
  while (offset < pcm.length) {
    const due = startedAt + (k * chunkMs) / speed;
    const wait = due - clock.now();
    if (wait > 0) await clock.sleep(wait);
    const end = Math.min(offset + chunkBytes, pcm.length);
    onChunk({ offsetMs: k * chunkMs, pcm: pcm.subarray(offset, end) }, clock.now());
    offset = end;
    k++;
  }
  return { startedAt, endedAt: clock.now() };
}

/** Wraps PCM16 mono in a RIFF/WAVE header. */
export function pcmToWav(pcm: Buffer, sampleRate: number): Buffer {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

/** Resamples PCM16 mono by linear interpolation (good enough for listening samples). */
export function resamplePcm16(pcm: Buffer, fromRate: number, toRate: number): Buffer {
  if (fromRate === toRate) return pcm;
  const inSamples = Math.floor(pcm.length / 2);
  const outSamples = Math.floor((inSamples * toRate) / fromRate);
  const out = Buffer.alloc(outSamples * 2);
  for (let i = 0; i < outSamples; i++) {
    const pos = (i * fromRate) / toRate;
    const i0 = Math.floor(pos);
    const i1 = Math.min(i0 + 1, inSamples - 1);
    const frac = pos - i0;
    const s0 = pcm.readInt16LE(i0 * 2);
    const s1 = pcm.readInt16LE(i1 * 2);
    out.writeInt16LE(Math.round(s0 + (s1 - s0) * frac), i * 2);
  }
  return out;
}
