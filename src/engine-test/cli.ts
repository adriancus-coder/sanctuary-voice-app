#!/usr/bin/env node
/**
 * Live interpretation engine benchmark.
 *
 *   npm run engine-test -- --audio service.wav --targets nb,en,ro,ru
 *
 * Feeds the audio file at real-time speed into each configured engine, one
 * session per target language, measures latency/robustness, and writes
 * transcripts, translated audio, raw events and metrics under out/ (git-ignored).
 * Keys come from the environment only; an engine whose key is missing is
 * skipped with a message, and with no keys at all the command exits cleanly.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { decodeToPcm16k, detectSpeech, encodePcmToMp3, msToBytes, pcmDurationMs, realClock } from './audio.ts';
import { AzureLiveInterpreterEngine } from './engines/azure.ts';
import { GeminiLiveTranslateEngine } from './engines/gemini.ts';
import { formatMs, makeSourceToWall } from './metrics.ts';
import type { RecordEntry } from './recorder.ts';
import { MockEngine } from './mock-engine.ts';
import { describeLanguageBehaviour, renderCostDetails, renderMetricsTable, renderSupportNotes, renderSupportTable } from './report.ts';
import { runSession, writeSessionOutputs, type SessionResult } from './runner.ts';
import type { Engine, EngineSupportReport, LanguageCode } from './types.ts';
import { INPUT_SAMPLE_RATE } from './types.ts';

const USAGE = `Usage: npm run engine-test -- --audio <file> [options]

  --audio <file>          Source recording (anything ffmpeg can read). Required unless --support-only.
  --targets a,b,c         Target languages (default nb,en,ro,ru).
  --spoken a,b            Languages the speaker may use, for the support check (default ro,nb).
  --engines gemini,azure  Engines to run (default both; "mock" runs a keyless fake engine to exercise the pipeline).
  --out <dir>             Output directory (default out/).
  --chunk-ms <n>          Audio chunk size fed to the engines (default 100).
  --speed <x>             Playback speed multiplier (default 1 = real time).
  --finish-timeout <ms>   Max wait for the engine to flush after the last chunk (default 20000).
  --serial                Run sessions one after another instead of concurrently.
  --azure-llm             Use the LLM-based Azure Live Interpreter (setfeature=llm).
  --azure-voice l=voice   Override an Azure voice, e.g. --azure-voice en=en-GB-SoniaNeural (repeatable).
  --gemini-voice <name>   Use a preset Gemini voice instead of voice replication.
  --samples-dir <dir>     Also write a listening sample per session as MP3 into this dir.
  --sample-start <s>      Start of the sample window on the source timeline (default 30).
  --sample-seconds <s>    Sample length (default 60).
  --support-only          Print the support tables and exit.
  --help
`;

interface Cli {
  readonly audio: string | undefined;
  readonly targets: readonly LanguageCode[];
  readonly spoken: readonly LanguageCode[];
  readonly engines: readonly string[];
  readonly out: string;
  readonly chunkMs: number;
  readonly speed: number;
  readonly finishTimeoutMs: number;
  readonly serial: boolean;
  readonly azureLlm: boolean;
  readonly azureVoices: Readonly<Record<string, string>>;
  readonly geminiVoice: string | undefined;
  readonly samplesDir: string | undefined;
  readonly sampleStartS: number;
  readonly sampleSeconds: number;
  readonly supportOnly: boolean;
}

function parseCli(argv: readonly string[]): Cli {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      audio: { type: 'string' },
      targets: { type: 'string', default: 'nb,en,ro,ru' },
      spoken: { type: 'string', default: 'ro,nb' },
      engines: { type: 'string', default: 'gemini,azure' },
      out: { type: 'string', default: 'out' },
      'chunk-ms': { type: 'string', default: '100' },
      speed: { type: 'string', default: '1' },
      'finish-timeout': { type: 'string', default: '20000' },
      serial: { type: 'boolean', default: false },
      'azure-llm': { type: 'boolean', default: false },
      'azure-voice': { type: 'string', multiple: true, default: [] },
      'gemini-voice': { type: 'string' },
      'samples-dir': { type: 'string' },
      'sample-start': { type: 'string', default: '30' },
      'sample-seconds': { type: 'string', default: '60' },
      'support-only': { type: 'boolean', default: false },
      help: { type: 'boolean', default: false },
    },
    strict: true,
  });
  if (values.help) {
    process.stdout.write(USAGE);
    process.exit(0);
  }
  const list = (s: string): string[] =>
    s
      .split(',')
      .map((x) => x.trim())
      .filter((x) => x.length > 0);
  const num = (s: string, name: string): number => {
    const n = Number(s);
    if (!Number.isFinite(n) || n <= 0) throw new Error(`--${name} must be a positive number`);
    return n;
  };
  const azureVoices: Record<string, string> = {};
  for (const kv of values['azure-voice']) {
    const [lang, voice] = kv.split('=');
    if (!lang || !voice) throw new Error(`--azure-voice expects lang=voice, got "${kv}"`);
    azureVoices[lang] = voice;
  }
  return {
    audio: values.audio,
    targets: list(values.targets),
    spoken: list(values.spoken),
    engines: list(values.engines),
    out: values.out,
    chunkMs: num(values['chunk-ms'], 'chunk-ms'),
    speed: num(values.speed, 'speed'),
    finishTimeoutMs: num(values['finish-timeout'], 'finish-timeout'),
    serial: values.serial,
    azureLlm: values['azure-llm'],
    azureVoices,
    geminiVoice: values['gemini-voice'],
    samplesDir: values['samples-dir'],
    sampleStartS: Number(values['sample-start']),
    sampleSeconds: num(values['sample-seconds'], 'sample-seconds'),
    supportOnly: values['support-only'],
  };
}

function buildEngines(cli: Cli): Engine[] {
  const engines: Engine[] = [];
  for (const id of cli.engines) {
    if (id === 'gemini') engines.push(new GeminiLiveTranslateEngine(cli.geminiVoice !== undefined ? { voiceName: cli.geminiVoice } : {}));
    else if (id === 'azure') engines.push(new AzureLiveInterpreterEngine({ llm: cli.azureLlm, voices: cli.azureVoices }));
    else if (id === 'mock') engines.push(new MockEngine({ clock: realClock, delayMs: 1200, outputRatio: 0.9, detectedLanguage: 'xx' }));
    else throw new Error(`unknown engine "${id}" (known: gemini, azure, mock — mock needs no key and exercises the pipeline)`);
  }
  return engines;
}

const log = (line: string): void => {
  process.stdout.write(line + '\n');
};

/** Cuts the translated audio that arrived while source seconds [startS, startS+seconds) were being fed. */
function cutSample(result: SessionResult, startS: number, seconds: number): Buffer {
  const feeds = result.recorder.entries.filter((e): e is Extract<RecordEntry, { kind: 'feed' }> => e.kind === 'feed');
  const toWall = makeSourceToWall(feeds);
  const from = toWall(startS * 1000);
  const to = toWall((startS + seconds) * 1000);
  if (Number.isNaN(from) || Number.isNaN(to)) return Buffer.alloc(0);
  const parts: Buffer[] = [];
  let audioIndex = 0;
  for (const e of result.recorder.entries) {
    if (e.kind !== 'audio') continue;
    const chunk = result.recorder.audioChunks[audioIndex];
    audioIndex++;
    if (chunk && e.wall >= from && e.wall < to) parts.push(chunk);
  }
  const pcm = Buffer.concat(parts);
  const maxBytes = msToBytes(seconds * 1000, result.recorder.outputSampleRate);
  return pcm.length > maxBytes ? pcm.subarray(0, maxBytes) : pcm;
}

async function main(): Promise<number> {
  const cli = parseCli(process.argv.slice(2));
  const engines = buildEngines(cli);

  log(`Engine test — targets: ${cli.targets.join(', ')}; spoken: ${cli.spoken.join(', ')}; engines: ${engines.map((e) => e.id).join(', ')}`);
  log('');
  const supportReports: EngineSupportReport[] = engines.map((e) => e.support(cli.targets, cli.spoken));
  log('## Language support (from provider documentation)');
  log('');
  log(renderSupportTable(supportReports, cli.targets, cli.spoken));
  log('');
  log(renderSupportNotes(supportReports));
  log('');
  if (cli.supportOnly) return 0;

  const runnable: Engine[] = [];
  for (const engine of engines) {
    if (engine.hasCredentials()) runnable.push(engine);
    else log(`SKIP ${engine.label}: no credentials in the environment (set ${engine.credentialEnvVars.join(' or ')}${engine.id === 'azure' ? ', plus AZURE_SPEECH_REGION or AZURE_SPEECH_ENDPOINT' : ''}).`);
  }
  if (runnable.length === 0) {
    log('No engine has credentials; nothing to run. Exiting cleanly.');
    return 0;
  }
  if (cli.audio === undefined) {
    log('ERROR: --audio <file> is required to run the engines.');
    return 2;
  }

  log(`Decoding ${cli.audio} to ${String(INPUT_SAMPLE_RATE)} Hz mono PCM...`);
  const pcm = await decodeToPcm16k(cli.audio);
  const durationMs = pcmDurationMs(pcm.length, INPUT_SAMPLE_RATE);
  const speech = detectSpeech(pcm, INPUT_SAMPLE_RATE);
  const speechMs = speech.reduce((a, s) => a + (s.endMs - s.startMs), 0);
  log(`Source: ${formatMs(durationMs)} total, ${formatMs(speechMs)} of speech in ${String(speech.length)} utterances. Feeding at ${String(cli.speed)}× real time in ${String(cli.chunkMs)} ms chunks.`);
  log('');

  const jobs: { engine: Engine; target: LanguageCode }[] = [];
  for (const engine of runnable) {
    const report = engine.support(cli.targets, cli.spoken);
    for (const target of cli.targets) {
      const support = report.languages.find((l) => l.code === target);
      if (support?.asOutput === 'no') {
        log(`SKIP ${engine.id} → ${target}: not supported as output (${support.note ?? 'per docs'}).`);
        continue;
      }
      jobs.push({ engine, target });
    }
  }

  const results: SessionResult[] = [];
  const failures: { engine: string; target: string; error: string }[] = [];
  const runJob = async ({ engine, target }: { engine: Engine; target: LanguageCode }): Promise<void> => {
    log(`START ${engine.id} → ${target}`);
    try {
      const result = await runSession(engine, target, pcm, {
        chunkMs: cli.chunkMs,
        speed: cli.speed,
        sourceCandidates: cli.spoken,
        sourceSpeech: speech,
        finishTimeoutMs: cli.finishTimeoutMs,
        log,
      });
      results.push(result);
      const dir = path.join(cli.out, engine.id, target);
      await writeSessionOutputs(dir, result);
      const m = result.metrics;
      log(`DONE  ${engine.id} → ${target}: first audio ${formatMs(m.timeToFirstAudioMs)}, content lag median ${m.contentLag ? formatMs(m.contentLag.medianMs) : 'n/a'}, drops ${String(m.drops)} → ${dir}`);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      failures.push({ engine: engine.id, target, error: message });
      log(`FAIL  ${engine.id} → ${target}: ${message}`);
    }
  };
  if (cli.serial) for (const job of jobs) await runJob(job);
  else await Promise.all(jobs.map(runJob));

  results.sort((a, b) => a.engineId.localeCompare(b.engineId) || a.target.localeCompare(b.target));

  const sampleFiles: string[] = [];
  if (cli.samplesDir !== undefined) {
    await mkdir(cli.samplesDir, { recursive: true });
    for (const r of results) {
      const sample = cutSample(r, cli.sampleStartS, cli.sampleSeconds);
      if (sample.length === 0) {
        log(`No translated audio in the sample window for ${r.engineId} → ${r.target}; no sample written.`);
        continue;
      }
      const file = path.join(cli.samplesDir, `${r.engineId}-${r.target}.mp3`);
      await encodePcmToMp3(sample, r.recorder.outputSampleRate, file);
      sampleFiles.push(file);
    }
  }

  const summary: string[] = [
    '# Engine test summary',
    '',
    `Source: \`${path.basename(cli.audio)}\` — ${formatMs(durationMs)}, ${formatMs(speechMs)} of speech in ${String(speech.length)} utterances; fed at ${String(cli.speed)}× real time. Run on ${new Date().toISOString()}.`,
    '',
    '## Language support (from provider documentation)',
    '',
    renderSupportTable(supportReports, cli.targets, cli.spoken),
    '',
    renderSupportNotes(supportReports),
    '',
    '## Measurements',
    '',
    renderMetricsTable(results),
    '',
    'Definitions: *first audio* = first translated audio byte minus the start of the first source utterance. *Lag* = translated-audio burst onset minus the matching source utterance onset (bursts and utterances matched in order; n = pairs). *Tail lag* = end of translated audio minus end of the last utterance. *Longest output gap* = longest wall-clock pause between translated-audio chunks, with how much of the corresponding source window (shifted by the median lag) contained speech. Cost = one hour of source audio for that one target, at list prices.',
    '',
    '## Cost detail',
    '',
    renderCostDetails(results),
    '',
    '## Behaviour notes',
    '',
    ...results.map((r) => {
      const lines = [`### ${r.engineId} → ${r.target}`, '', `- Source language: ${describeLanguageBehaviour(r.metrics)}`];
      if (r.metrics.outputAudioMs === 0) lines.push('- No translated audio was produced (if the detected source equals the target, this is the engine staying silent).');
      for (const n of r.recorder.notes()) lines.push(`- note: ${n}`);
      for (const e of r.metrics.errors) lines.push(`- error: ${e}`);
      return lines.join('\n');
    }),
    '',
  ];
  if (failures.length > 0) {
    summary.push('## Failed sessions', '', ...failures.map((f) => `- ${f.engine} → ${f.target}: ${f.error}`), '');
  }
  if (sampleFiles.length > 0) summary.push('## Samples', '', ...sampleFiles.map((f) => `- ${f}`), '');

  await mkdir(cli.out, { recursive: true });
  const summaryPath = path.join(cli.out, 'summary.md');
  await writeFile(summaryPath, summary.join('\n'));
  log('');
  log(renderMetricsTable(results));
  log('');
  log(`Summary written to ${summaryPath}`);
  return failures.length > 0 && results.length === 0 ? 1 : 0;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (err: unknown) => {
    process.stderr.write(`engine-test failed: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
  },
);
