import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Clock, SpeechSegment } from './audio.ts';
import { detectSpeech, feedRealtime, pcmDurationMs, pcmToWav, realClock } from './audio.ts';
import { computeMetrics, type SessionMetrics } from './metrics.ts';
import { SessionRecorder } from './recorder.ts';
import type { CostEstimate, Engine, LanguageCode, UsageStats } from './types.ts';
import { INPUT_SAMPLE_RATE } from './types.ts';

export interface RunOptions {
  readonly clock?: Clock;
  readonly chunkMs?: number;
  readonly speed?: number;
  readonly sourceCandidates?: readonly LanguageCode[];
  /** Pre-computed speech segments; detected from the audio when omitted. */
  readonly sourceSpeech?: readonly SpeechSegment[];
  /** How long to wait for the engine to flush after the last chunk. */
  readonly finishTimeoutMs?: number;
  readonly log?: (line: string) => void;
}

export interface SessionResult {
  readonly engineId: string;
  readonly target: LanguageCode;
  readonly recorder: SessionRecorder;
  readonly metrics: SessionMetrics;
  readonly cost: CostEstimate;
  readonly sourceSpeech: readonly SpeechSegment[];
}

/** Feeds one audio file to one engine session for one target language and measures it. */
export async function runSession(engine: Engine, target: LanguageCode, sourcePcm: Buffer, options: RunOptions = {}): Promise<SessionResult> {
  const clock = options.clock ?? realClock;
  const log = options.log ?? (() => undefined);
  const sourceSpeech = options.sourceSpeech ?? detectSpeech(sourcePcm, INPUT_SAMPLE_RATE);
  const sourceDurationMs = pcmDurationMs(sourcePcm.length, INPUT_SAMPLE_RATE);

  let recorder: SessionRecorder | null = null;
  const pendingEvents: Parameters<SessionRecorder['onEvent']>[0][] = [];
  const session = await engine.openSession({ target, sourceCandidates: options.sourceCandidates ?? [] }, (event) => {
    if (recorder) recorder.onEvent(event);
    else pendingEvents.push(event);
    if (event.type === 'error') log(`  [${engine.id}/${target}] error: ${event.message}`);
    if (event.type === 'drop') log(`  [${engine.id}/${target}] session dropped: ${event.reason}`);
    if (event.type === 'reconnect') log(`  [${engine.id}/${target}] reconnected`);
    if (event.type === 'language') log(`  [${engine.id}/${target}] source language: ${event.code}`);
  });
  recorder = new SessionRecorder(session.outputSampleRate, () => clock.now());
  for (const e of pendingEvents) recorder.onEvent(e);

  recorder.lifecycle('feed_start');
  const rec = recorder;
  await feedRealtime(
    sourcePcm,
    INPUT_SAMPLE_RATE,
    (chunk, wallNow) => {
      rec.feed(chunk.offsetMs, pcmDurationMs(chunk.pcm.length, INPUT_SAMPLE_RATE), wallNow);
      session.sendAudio(chunk.pcm);
    },
    { clock, ...(options.chunkMs !== undefined ? { chunkMs: options.chunkMs } : {}), ...(options.speed !== undefined ? { speed: options.speed } : {}) },
  );
  recorder.lifecycle('feed_end');

  const finishTimeoutMs = options.finishTimeoutMs ?? 20_000;
  const abort = new AbortController();
  await Promise.race([
    session.finish().finally(() => {
      abort.abort();
    }),
    clock.sleep(finishTimeoutMs, abort.signal).then(() => {
      if (!abort.signal.aborted) log(`  [${engine.id}/${target}] finish timed out after ${String(finishTimeoutMs)} ms`);
    }),
  ]);
  recorder.lifecycle('finished');
  await session.close();

  // Output bursts are separated by pauses in arrival; when the file is fed faster
  // than real time those pauses shrink by the same factor.
  const metrics = computeMetrics(recorder.entries, sourceSpeech, sourceDurationMs, { burstGapMs: 700 / (options.speed ?? 1) });
  const cost = engine.estimateCostPerHour(scaleToHour(metrics));
  return { engineId: engine.id, target, recorder, metrics, cost, sourceSpeech };
}

/** Scales what one run consumed to a one-hour service, for the cost estimate. */
export function scaleToHour(metrics: SessionMetrics): UsageStats {
  const hours = Math.max(metrics.sourceDurationMs, 1) / 3_600_000;
  const scale = 1 / hours;
  const t = metrics.tokens;
  const sc = (n: number | undefined): number | undefined => (n === undefined ? undefined : n * scale);
  const tokens: { -readonly [K in keyof typeof t]: (typeof t)[K] } = {};
  const ia = sc(t.inputAudioTokens);
  const it = sc(t.inputTextTokens);
  const oa = sc(t.outputAudioTokens);
  const ot = sc(t.outputTextTokens);
  if (ia !== undefined) tokens.inputAudioTokens = ia;
  if (it !== undefined) tokens.inputTextTokens = it;
  if (oa !== undefined) tokens.outputAudioTokens = oa;
  if (ot !== undefined) tokens.outputTextTokens = ot;
  return {
    sourceAudioSeconds: 3600,
    outputAudioSeconds: (metrics.outputAudioMs / 1000) * scale,
    outputTextChars: metrics.outputTextChars * scale,
    tokens,
  };
}

/** Writes transcript, audio, events and metrics for one session under `dir`. */
export async function writeSessionOutputs(dir: string, result: SessionResult): Promise<void> {
  await mkdir(dir, { recursive: true });
  const pcm = result.recorder.translatedPcm();
  await Promise.all([
    writeFile(path.join(dir, 'translation.txt'), result.recorder.translatedText() + '\n'),
    writeFile(path.join(dir, 'source-transcript.txt'), result.recorder.sourceText() + '\n'),
    writeFile(path.join(dir, 'translation.wav'), pcmToWav(pcm, result.recorder.outputSampleRate)),
    writeFile(path.join(dir, 'events.jsonl'), result.recorder.entries.map((e) => JSON.stringify(e)).join('\n') + '\n'),
    writeFile(path.join(dir, 'metrics.json'), JSON.stringify({ metrics: result.metrics, cost: result.cost, sourceSpeech: result.sourceSpeech }, null, 2) + '\n'),
  ]);
}
