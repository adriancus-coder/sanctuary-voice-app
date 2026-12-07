# Sanctuary Voice — `next`

Clean-slate rewrite of Sanctuary Voice: live interpretation of church services
(speech in → translated speech and text out) for phones and the main screen.

This branch has **no shared history** with `main`. It is built from scratch in
TypeScript on the current Node LTS (Node 24) and will **later replace `main` by
switching the Render service's branch to `next`**, so the public domain never
changes. Nothing here is deployed yet.

## Requirements

- Node 24 (current LTS). Types are stripped by Node itself; there is no build step.
- API keys are read from the environment only (see `.env.example`). They are
  never committed, and neither are recordings of a service.

## Commands

```bash
npm install
npm run check        # typecheck + lint + tests
npm run typecheck
npm run lint
npm test
```

## Engine test

`npm run engine-test` benchmarks live speech-to-speech interpretation engines
against a recording, one session per target language, fed at real-time speed:

```bash
npm run engine-test -- --audio service.wav --targets nb,en,ro,ru
npm run engine-test -- --support-only          # just the documented language support
npm run engine-test -- --help
```

Engines: Google Gemini 4 Live Translate (`gemini-4-live-translate`, Gemini Live
API) and Azure AI Speech Live Interpreter. Each needs its key in the
environment (see `.env.example`); an engine without a key is skipped, and with
no keys at all the command prints the support tables and exits cleanly.
`ffmpeg` must be on the PATH (it decodes the input and encodes MP3 samples).

Per engine and target it writes `out/<engine>/<target>/` (git-ignored):
`translation.txt`, `source-transcript.txt`, `translation.wav`, `events.jsonl`,
`metrics.json`; plus `out/summary.md` with the support table, the measurements
(time to first translated audio, lag median/p95, tail lag, drops/reconnects,
longest output gap, detected source language, estimated cost per hour) and
behaviour notes. `--samples-dir docs/samples` additionally writes one MP3 per
session covering the same source window (`--sample-start`, `--sample-seconds`).

The measuring code is engine-agnostic and unit-tested with a mock engine
(`npm test`); `--engines mock` runs that mock end to end without any key.
