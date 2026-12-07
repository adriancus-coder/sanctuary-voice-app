import type { SpeechSegment } from './audio.ts';
import type { RecordEntry } from './recorder.ts';
import type { TokenUsage } from './types.ts';

export interface LanguageObservation {
  readonly code: string;
  /** Source-audio offset (ms) of the feed position when the engine reported it. */
  readonly atSourceMs: number;
}

export interface OutputGap {
  readonly gapMs: number;
  /** Source offsets the gap corresponds to (shifted back by the median lag), and how much of that the speaker was talking. */
  readonly fromSourceMs: number;
  readonly toSourceMs: number;
  readonly sourceSpeechFraction: number;
}

export interface SessionMetrics {
  readonly sourceDurationMs: number;
  readonly sourceSpeechMs: number;
  readonly sourceUtterances: number;
  readonly outputAudioMs: number;
  readonly outputBursts: number;
  readonly outputTextChars: number;
  /** First translated audio byte minus the start of the first source utterance. null = no audio came back. */
  readonly timeToFirstAudioMs: number | null;
  /** Onset lag per matched (utterance, burst) pair: burst start − utterance start, wall-clock. */
  readonly onsetLag: { readonly medianMs: number; readonly p95Ms: number; readonly samples: number } | null;
  /** End of the last translated audio minus the end of the last source utterance. */
  readonly tailLagMs: number | null;
  readonly longestOutputGap: OutputGap | null;
  readonly drops: number;
  readonly reconnects: number;
  readonly errors: readonly string[];
  readonly languages: readonly LanguageObservation[];
  readonly languageSwitches: number;
  readonly tokens: TokenUsage;
}

export interface MetricsOptions {
  /** Wall-clock gap between output audio arrivals that separates two bursts. */
  readonly burstGapMs?: number;
}

export function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return NaN;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx] ?? NaN;
}

interface Burst {
  readonly startWall: number;
  readonly endWall: number;
  readonly durationMs: number;
}

function groupBursts(audio: readonly Extract<RecordEntry, { kind: 'audio' }>[], gapMs: number): Burst[] {
  const bursts: Burst[] = [];
  let cur: { start: number; end: number; dur: number } | null = null;
  for (const a of audio) {
    if (cur && a.wall - cur.end > gapMs) {
      bursts.push({ startWall: cur.start, endWall: cur.end, durationMs: cur.dur });
      cur = null;
    }
    cur ??= { start: a.wall, end: a.wall, dur: 0 };
    cur.end = a.wall;
    cur.dur += a.durationMs;
  }
  if (cur) bursts.push({ startWall: cur.start, endWall: cur.end, durationMs: cur.dur });
  return bursts;
}

/** Piecewise-linear mapping from source offset to wall-clock time, built from the feed record. */
export function makeSourceToWall(feeds: readonly Extract<RecordEntry, { kind: 'feed' }>[]): (sourceMs: number) => number {
  if (feeds.length === 0) return () => NaN;
  return (sourceMs) => {
    let chunk = feeds[0];
    for (const f of feeds) {
      if (f.offsetMs <= sourceMs) chunk = f;
      else break;
    }
    if (!chunk) return NaN;
    // Within a chunk, assume the same pace as the chunk cadence.
    const idx = feeds.indexOf(chunk);
    const next = feeds[idx + 1];
    const paceMsPerSourceMs = next && next.offsetMs > chunk.offsetMs ? (next.wall - chunk.wall) / (next.offsetMs - chunk.offsetMs) : 1;
    return chunk.wall + (sourceMs - chunk.offsetMs) * paceMsPerSourceMs;
  };
}

/** Inverse of makeSourceToWall: wall-clock time to source offset (clamped to the fed range). */
export function makeWallToSource(feeds: readonly Extract<RecordEntry, { kind: 'feed' }>[]): (wall: number) => number {
  if (feeds.length === 0) return () => NaN;
  const last = feeds[feeds.length - 1];
  return (wall) => {
    let chunk = feeds[0];
    for (const f of feeds) {
      if (f.wall <= wall) chunk = f;
      else break;
    }
    if (!chunk || !last) return NaN;
    const idx = feeds.indexOf(chunk);
    const next = feeds[idx + 1];
    const pace = next && next.wall > chunk.wall ? (next.offsetMs - chunk.offsetMs) / (next.wall - chunk.wall) : 1;
    return Math.min(last.offsetMs + last.durationMs, chunk.offsetMs + Math.max(0, wall - chunk.wall) * pace);
  };
}

function speechOverlapMs(segments: readonly SpeechSegment[], fromMs: number, toMs: number): number {
  let total = 0;
  for (const s of segments) {
    const a = Math.max(fromMs, s.startMs);
    const b = Math.min(toMs, s.endMs);
    if (b > a) total += b - a;
  }
  return total;
}

export function computeMetrics(entries: readonly RecordEntry[], sourceSpeech: readonly SpeechSegment[], sourceDurationMs: number, options: MetricsOptions = {}): SessionMetrics {
  const burstGapMs = options.burstGapMs ?? 700;
  const feeds = entries.filter((e): e is Extract<RecordEntry, { kind: 'feed' }> => e.kind === 'feed');
  const audio = entries.filter((e): e is Extract<RecordEntry, { kind: 'audio' }> => e.kind === 'audio');
  const toWall = makeSourceToWall(feeds);
  const toSource = makeWallToSource(feeds);

  const outputAudioMs = audio.reduce((acc, a) => acc + a.durationMs, 0);
  const bursts = groupBursts(audio, burstGapMs);
  const firstUtterance = sourceSpeech[0];
  const firstAudio = audio[0];
  const lastAudio = audio[audio.length - 1];
  const lastUtterance = sourceSpeech[sourceSpeech.length - 1];

  const timeToFirstAudioMs = firstAudio ? firstAudio.wall - (firstUtterance ? toWall(firstUtterance.startMs) : (feeds[0]?.wall ?? firstAudio.wall)) : null;

  const lags: number[] = [];
  const pairs = Math.min(bursts.length, sourceSpeech.length);
  for (let i = 0; i < pairs; i++) {
    const u = sourceSpeech[i];
    const b = bursts[i];
    if (u && b) lags.push(b.startWall - toWall(u.startMs));
  }
  lags.sort((a, b) => a - b);
  const onsetLag = lags.length > 0 ? { medianMs: percentile(lags, 50), p95Ms: percentile(lags, 95), samples: lags.length } : null;

  const tailLagMs = lastAudio && lastUtterance ? lastAudio.wall - toWall(lastUtterance.endMs) : null;

  // The output lags the source, so the source window a gap corresponds to is
  // shifted back by the typical lag before asking "was the speaker talking?".
  const lagShiftMs = onsetLag?.medianMs ?? 0;
  let longestOutputGap: OutputGap | null = null;
  for (let i = 1; i < audio.length; i++) {
    const prev = audio[i - 1];
    const cur = audio[i];
    if (!prev || !cur) continue;
    const gapMs = cur.wall - prev.wall;
    if (!longestOutputGap || gapMs > longestOutputGap.gapMs) {
      const fromSourceMs = Math.max(0, toSource(prev.wall) - lagShiftMs);
      const toSourceMs = Math.max(0, toSource(cur.wall) - lagShiftMs);
      const span = Math.max(1, toSourceMs - fromSourceMs);
      longestOutputGap = { gapMs, fromSourceMs, toSourceMs, sourceSpeechFraction: speechOverlapMs(sourceSpeech, fromSourceMs, toSourceMs) / span };
    }
  }

  const languages: LanguageObservation[] = [];
  let languageSwitches = 0;
  for (const e of entries) {
    if (e.kind !== 'language') continue;
    const prev = languages[languages.length - 1];
    if (prev?.code !== e.code) {
      if (prev) languageSwitches++;
      languages.push({ code: e.code, atSourceMs: toSource(e.wall) });
    }
  }

  const tokens = entries.reduce<TokenUsage>((acc, e) => (e.kind === 'usage' ? mergeUsage(acc, e.usage) : acc), {});

  return {
    sourceDurationMs,
    sourceSpeechMs: sourceSpeech.reduce((acc, s) => acc + (s.endMs - s.startMs), 0),
    sourceUtterances: sourceSpeech.length,
    outputAudioMs,
    outputBursts: bursts.length,
    outputTextChars: entries.reduce((acc, e) => acc + (e.kind === 'text' && e.final ? e.text.length : 0), 0),
    timeToFirstAudioMs,
    onsetLag,
    tailLagMs,
    longestOutputGap,
    drops: entries.filter((e) => e.kind === 'drop').length,
    reconnects: entries.filter((e) => e.kind === 'reconnect').length,
    errors: entries.flatMap((e) => (e.kind === 'error' ? [e.message] : [])),
    languages,
    languageSwitches,
    tokens,
  };
}

/** Adds token usage. Engines that report cumulative totals must emit only the final one. */
export function mergeUsage(a: TokenUsage, b: TokenUsage): TokenUsage {
  const add = (x: number | undefined, y: number | undefined): number | undefined => (x === undefined && y === undefined ? undefined : (x ?? 0) + (y ?? 0));
  const out: { -readonly [K in keyof TokenUsage]: TokenUsage[K] } = {};
  const ia = add(a.inputAudioTokens, b.inputAudioTokens);
  const it = add(a.inputTextTokens, b.inputTextTokens);
  const oa = add(a.outputAudioTokens, b.outputAudioTokens);
  const ot = add(a.outputTextTokens, b.outputTextTokens);
  if (ia !== undefined) out.inputAudioTokens = ia;
  if (it !== undefined) out.inputTextTokens = it;
  if (oa !== undefined) out.outputAudioTokens = oa;
  if (ot !== undefined) out.outputTextTokens = ot;
  return out;
}

export function formatMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || Number.isNaN(ms)) return 'n/a';
  return `${(ms / 1000).toFixed(2)} s`;
}
