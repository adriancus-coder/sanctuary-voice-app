# Sanctuary Voice

Live translation of a church service. The speaker's voice goes in once; each
person hears it in their own language on their phone, and can read it. Listeners
need no account and no app: they scan the church's QR code.

The app is a clean rewrite that runs as one web service. It shares no history
with the old app, which is preserved on the branches
`archive/main-old-app-2026-12` and `archive/dev-old-app-2026-12`.

## Branches

| | |
| --- | --- |
| `main` | Production, sanctuaryvoice.com. Never committed to directly |
| `dev` | The test branch, dev.sanctuaryvoice.com. Work happens here |
| `archive/main-old-app-2026-12` | The old app (its `main`), kept as an archive |
| `archive/dev-old-app-2026-12` | The old app's `dev`, kept as an archive |
| `next` | Retired. Where this app was built; no work goes there |

`dev` reaches `main` only by a fast-forward from `dev`, never on a Sunday.

## Where to read

| | |
| --- | --- |
| `docs/SPEC.md` | The brief the app was built to, verbatim |
| `docs/PROGRESS.md` | What is done, with commits, and what has not been verified for real |
| `docs/ARCHITECTURE.md` | The pieces, and the path of sound and text |
| `docs/DEPLOY.md` | The test address step by step, then replacing production |
| `docs/OPERATIONS.md` | What to do when something fails during a service |
| `docs/TEST-PLAN.md` | Before, during and after a real service |
| `docs/COSTS.md` | What a service costs, from the providers' current prices |
| `docs/PRIVACY.md` | What is handled, where it goes, how long it stays |
| `docs/BRIDGE.md` | The connection to the worship app |
| `docs/ENGINE-TEST.md` | How the translation engine was chosen |

## Requirements

- Node 24. Node runs the TypeScript sources directly; only the web client is
  built.
- Keys are read from the environment only (`.env.example` explains every
  variable). They are never committed, and neither are recordings of a service.

## Commands

```bash
npm install
npm run check          # typecheck + lint + tests; must pass before every commit
npm run dev:server     # the server, restarting on change (port 8080)
npm run dev:client     # the web client with hot reload
npm run build:client   # the production web client into client/dist
npm start              # the server as it runs in production
npm run add-church -- --name "…" --email owner@…   # another church
npm run backup -- <file>                            # copy the database
npm run android:sync   # prepare the Android project (needs Node 24)
```

Without keys the server still starts: the team screens work, and each missing
feature (live audio, translation, email) says so when it is used.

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
