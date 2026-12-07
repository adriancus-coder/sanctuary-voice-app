import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectSpeech, msToBytes, pcmDurationMs, pcmToWav, resamplePcm16 } from './audio.ts';
import { FakeClock } from './fake-clock.ts';
import { computeContentLag, computeMetrics, mergeUsage, percentile } from './metrics.ts';
import type { RecordEntry } from './recorder.ts';
import { MockEngine } from './mock-engine.ts';
import { runSession, scaleToHour } from './runner.ts';
import { INPUT_SAMPLE_RATE } from './types.ts';

/** Builds 16 kHz PCM: alternating speech (sine) and silence segments. */
function synthSource(pattern: readonly { speech: boolean; ms: number }[]): Buffer {
  const parts = pattern.map(({ speech, ms }) => {
    const buf = Buffer.alloc(msToBytes(ms, INPUT_SAMPLE_RATE));
    if (speech) {
      for (let i = 0; i < buf.length / 2; i++) buf.writeInt16LE(Math.round(Math.sin((i * 2 * Math.PI * 220) / INPUT_SAMPLE_RATE) * 8000), i * 2);
    }
    return buf;
  });
  return Buffer.concat(parts);
}

test('percentile picks nearest-rank values', () => {
  assert.equal(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 50), 5);
  assert.equal(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 95), 10);
  assert.ok(Number.isNaN(percentile([], 50)));
});

test('detectSpeech finds utterances separated by silence', () => {
  const pcm = synthSource([
    { speech: false, ms: 1000 },
    { speech: true, ms: 2000 },
    { speech: false, ms: 1500 },
    { speech: true, ms: 1000 },
    { speech: false, ms: 500 },
  ]);
  const segs = detectSpeech(pcm, INPUT_SAMPLE_RATE);
  assert.equal(segs.length, 2);
  assert.ok(Math.abs((segs[0]?.startMs ?? 0) - 1000) <= 40);
  assert.ok(Math.abs((segs[0]?.endMs ?? 0) - 3000) <= 40);
  assert.ok(Math.abs((segs[1]?.startMs ?? 0) - 4500) <= 40);
});

test('pcm helpers: wav header, duration, resample', () => {
  const pcm = Buffer.alloc(msToBytes(100, 24_000));
  assert.equal(pcmDurationMs(pcm.length, 24_000), 100);
  const wav = pcmToWav(pcm, 24_000);
  assert.equal(wav.length, pcm.length + 44);
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wav.readUInt32LE(24), 24_000);
  assert.equal(resamplePcm16(pcm, 24_000, 16_000).length, msToBytes(100, 16_000));
});

test('mergeUsage adds only fields that were reported', () => {
  assert.deepEqual(mergeUsage({}, {}), {});
  assert.deepEqual(mergeUsage({ inputAudioTokens: 5 }, { inputAudioTokens: 7, outputAudioTokens: 1 }), { inputAudioTokens: 12, outputAudioTokens: 1 });
});

test('computeMetrics on an empty record reports no audio', () => {
  const m = computeMetrics([], [], 10_000);
  assert.equal(m.timeToFirstAudioMs, null);
  assert.equal(m.contentLag, null);
  assert.equal(m.longestOutputGap, null);
  assert.equal(m.outputBursts, 0);
});

test('runSession with the mock engine measures the configured lag', async () => {
  const clock = new FakeClock();
  const engine = new MockEngine({ clock, delayMs: 1500, outputRatio: 0.8, detectedLanguage: 'ro' });
  const pcm = synthSource([
    { speech: false, ms: 1000 },
    { speech: true, ms: 2000 },
    { speech: false, ms: 1500 },
    { speech: true, ms: 1000 },
    { speech: false, ms: 1500 },
    { speech: true, ms: 1500 },
    { speech: false, ms: 1000 },
  ]);
  const result = await clock.runUntil(runSession(engine, 'en', pcm, { clock, chunkMs: 100 }));
  const m = result.metrics;

  assert.equal(m.sourceDurationMs, 9500);
  assert.equal(m.sourceUtterances, 3);
  // Each speech chunk is answered 1.5 s after it was fed, so onset lag ≈ delay.
  assert.ok(m.timeToFirstAudioMs !== null && Math.abs(m.timeToFirstAudioMs - 1500) <= 100, String(m.timeToFirstAudioMs));
  // The mock emits no source transcript, so there are no anchors to pin content lag to.
  assert.equal(m.contentLag, null);
  assert.equal(m.outputBursts, 3);
  assert.ok(Math.abs(m.outputAudioMs - 4500 * 0.8) <= 1);
  assert.ok(m.tailLagMs !== null && Math.abs(m.tailLagMs - 1500) <= 100, String(m.tailLagMs));
  // Longest gap in output is the 1.5 s source pause (output is one chunk per 100 ms while speech runs).
  assert.ok(m.longestOutputGap, 'gap computed');
  assert.ok(Math.abs(m.longestOutputGap.gapMs - 1600) <= 100, JSON.stringify(m.longestOutputGap));
  assert.ok(m.longestOutputGap.sourceSpeechFraction < 0.2);
  assert.equal(m.drops, 0);
  assert.equal(m.reconnects, 0);
  assert.deepEqual(
    m.languages.map((l) => l.code),
    ['ro'],
  );
  assert.equal(m.languageSwitches, 0);
  assert.ok(result.recorder.translatedText().includes('[en] chunk@1000'));
  assert.equal(result.cost.usdPerHour, 1);
  assert.equal(result.recorder.translatedPcm().length, msToBytes(4500 * 0.8, 24_000));
});

test('runSession counts drops and reconnects from the engine', async () => {
  const clock = new FakeClock();
  const engine = new MockEngine({ clock, delayMs: 500, dropAtMs: [1500, 3000] });
  const pcm = synthSource([{ speech: true, ms: 4000 }]);
  const { metrics } = await clock.runUntil(runSession(engine, 'nb', pcm, { clock, chunkMs: 100 }));
  assert.equal(metrics.drops, 2);
  assert.equal(metrics.reconnects, 2);
});

const srcFrag = (wall: number, text: string): RecordEntry => ({ wall, kind: 'source_text', text, final: false });
const txFrag = (wall: number, text: string): RecordEntry => ({ wall, kind: 'text', text, final: false });

test('computeContentLag anchors on numbers and names and ignores common words', () => {
  const entries: RecordEntry[] = [
    srcFrag(1000, 'in the year 2026 the'),
    txFrag(2500, 'in 2026,'), // 2026: 2500 − 1000 = 1500
    srcFrag(5000, 'brother Nelu said'),
    txFrag(6200, 'brother Nelu said that'), // Nelu: 6200 − 5000 = 1200
    srcFrag(9000, 'give 100 lei'),
    txFrag(11_000, 'give 100 lei'), // 100: 11000 − 9000 = 2000; lowercase give/lei do not anchor
    srcFrag(13_000, 'Gehazi listened'), // never translated → no sample
    srcFrag(30_000, '42 times'),
    txFrag(60_000, '42 times'), // 30 s later, past the 15 s cap → dropped
  ];
  const lag = computeContentLag(entries);
  assert.ok(lag, 'content lag computed');
  assert.equal(lag.samples, 3); // 2026, Nelu, 100 — not Gehazi, not the capped 42, not give/lei
  assert.equal(lag.medianMs, 1500); // sorted [1200, 1500, 2000]
  assert.equal(lag.p95Ms, 2000);
  assert.equal(computeContentLag([]), null);
});

test('computeContentLag matches a repeated token to the nearest later occurrence, each used once', () => {
  const entries: RecordEntry[] = [
    srcFrag(1000, 'Israel'),
    txFrag(2000, 'Israel'), // → 1000
    srcFrag(5000, 'Israel'),
    txFrag(7000, 'Israel'), // → 2000 (not stolen by the first source anchor)
  ];
  const lag = computeContentLag(entries);
  assert.ok(lag);
  assert.equal(lag.samples, 2);
  assert.equal(lag.medianMs, 1000);
  assert.equal(lag.p95Ms, 2000);
});

test('computeContentLag honors the lead tolerance and the max-lag cap', () => {
  const entries: RecordEntry[] = [
    srcFrag(10_000, 'Samaria'),
    txFrag(9500, 'Samaria'), // 500 ms early — inside the 1 s lead tolerance → kept
    srcFrag(20_000, 'Egypt'),
    txFrag(40_000, 'Egypt'), // 20 s late — past the default 15 s cap → dropped
  ];
  const lag = computeContentLag(entries);
  assert.ok(lag);
  assert.equal(lag.samples, 1);
  assert.equal(lag.medianMs, -500);
});

test('scaleToHour scales measured usage to one hour of source', () => {
  const m = computeMetrics([], [], 30 * 60 * 1000);
  const usage = scaleToHour({ ...m, outputAudioMs: 10 * 60 * 1000, outputTextChars: 1000, tokens: { inputAudioTokens: 1000 } });
  assert.equal(usage.sourceAudioSeconds, 3600);
  assert.equal(usage.outputAudioSeconds, 1200);
  assert.equal(usage.outputTextChars, 2000);
  assert.equal(usage.tokens.inputAudioTokens, 2000);
});
