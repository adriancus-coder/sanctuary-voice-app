# Architecture

Sanctuary Voice translates a church service live. The speaker's voice goes in
once; each listener hears it in their own language on their phone, and can read
it. This page says what the pieces are and how sound and text travel.

## One web service

Everything is one Node process (`src/server/index.ts`): the API, the realtime
channel, the built web client and the server-side audio worker. There is one
SQLite file on a persistent disk. Nothing else is deployed.

```
                         ┌──────────────── one web service (Render) ───────────────┐
 operator's browser ────▶│ Fastify: API, sign-in, team pages                        │
   microphone ─┐         │ realtime channel  /api/live/ws   (state, text, commands) │
               │         │ worship bridge    /socket.io  /api/bridge/*              │
               │         │ live service per church:                                 │
               ▼         │   engine sessions (Gemini) ── pacer ── audio worker      │
        LiveKit Cloud ◀──┼───────────────────────────────────────────┘              │
        (audio only)     │ SQLite on the disk (accounts, settings, diagnostics)     │
               │         └──────────────────────────────────────────────────────────┘
               ▼
 listeners' phones, line-out page  (audio from LiveKit; everything else from the app)
```

Two outside services carry the live path, and one sends email:

| Service | Used for | Code |
| --- | --- | --- |
| Google Gemini API | Speech-to-speech translation (`gemini-4-live-translate`, one session per target language); short text translation (`gemini-3.5-flash-lite`); short voice clips (`gemini-3.8-flash-lite-tts`) | `src/engine-test/engines/gemini.ts`, `src/server/ai/` |
| LiveKit Cloud | Carrying audio (WebRTC): the operator's microphone in, one translated track per language out | `src/server/live/livekit.ts`, `transport-livekit.ts`, `client/src/listener/audio.ts`, `client/src/team/mic.ts` |
| Resend | Invitation and password-reset emails | `src/server/mail/` |

Only audio goes through LiveKit. State, text, commands and diagnostics use the
app's own WebSocket channel, so a listener with a bad audio connection can still
read, and the team still sees the phone.

## Code layout

| Path | What is there |
| --- | --- |
| `src/server/app.ts`, `context.ts`, `config.ts` | Building the app; every dependency in one context object; environment variables |
| `src/server/db/` | SQLite and its numbered migrations (applied at start) |
| `src/server/auth/`, `routes/auth.ts`, `routes/team.ts` | Team accounts: passkeys, passwords, invitations, resets, sessions |
| `src/server/churches/` | Churches, their languages and settings |
| `src/server/live/` | The live service: engine sessions, pacing, the audio worker, the realtime hub, signals, listener health and delay |
| `src/server/bridge/`, `routes/bridge.ts` | The worship-app bridge (see `BRIDGE.md`) |
| `src/server/ai/` | Text translation and voice clips for signals, messages and songs |
| `src/server/cli/` | Commands run by hand: add a church, back up the database |
| `src/i18n/` | Listener strings (ro, nb, en, ru), team strings (ro, en, nb) and the front page's (ro, nb, en, ru), with parity tests |
| `src/engine-test/` | The engine interface, the Gemini adapter, a mock engine, and the benchmark tool |
| `client/src/listener/` | Listener screens (dark) |
| `client/src/lineout/` | The line-out page for the mixer |
| `client/front.html`, `client/src/front/`, `src/lib/front-page.ts`, `routes/front.ts` | The front page at `/`: a template filled per language by the server, with its own script and styles |
| `src/server/routes/team-host.ts` | The team app on its own host (`TEAM_ORIGIN`): its pages at the root, `/team` moving there (301), other pages moving back to the main site, the team manifest |
| `client/src/team/` | Team screens (light): sign-in, operator, settings, team. Mounted at `/team` or at the root of the team host (`base.ts`). The tabs move inside the page (`nav.ts`); the microphone, its sending and the live connection belong to one live session for the signed-in person (`live-session.ts`), not to a screen |
| `client/src/ui/`, `client/src/styles/` | Design tokens and shared components |
| `android/`, `capacitor.config.ts`, `src/android/` | The Android app (a shell around the site) |

The client is Preact, built by Vite into `client/dist`, and served by the same
process in production. The server runs TypeScript directly on Node 24; there is
no server build step.

## The live path

1. **Microphone in.** The operator's browser captures the chosen microphone and
   publishes it to the church's LiveKit room. Only team members get a token that
   may publish.
2. **Worker.** When the service is started, the server joins the same room as a
   participant named `worker` (`transport-livekit.ts`), reads the microphone as
   16 kHz mono and hands the frames to the live service.
3. **Engine.** For every language that has a consumer, the live service keeps
   one Gemini Live session open and streams the microphone into it. The source
   language is detected (Romanian or Norwegian); nothing is typed or chosen
   during the service. A language with no consumer has no session and costs
   nothing. A consumer is a listener, a line-out page, or a connected worship
   app.
4. **Same language.** While the detected source equals a target language, that
   target's audio is muted and its listeners are told the speaker is speaking
   their language.
5. **Pacing.** Translated audio is queued per language and released in real
   time (`pacing.ts`). If the queue grows past about 4 s it plays at 1.15×
   (pitch kept) until it has caught up; past about 12 s it jumps to the live
   edge. This keeps the delay from growing over a long sermon.
6. **Out.** The worker publishes one audio track per language (Opus, 32 kbit/s).
   Each phone subscribes to exactly one track.
   **At songs**, when the church allows it, the worker also publishes
   `song_original`: the operator's microphone (the mixer) relayed at 48 kHz,
   Opus 64 kbit/s, from the first section to `song.clear`. Phones and
   line-outs subscribe to it as well and mix it on the device (see
   `docs/BRIDGE.md`). The operator's own `mic` track may be subscribed by the
   worker only (`setTrackSubscriptionPermissions`).
7. **Text.** The engine's transcript of the translation is cut into paragraphs
   and sent over the realtime channel to listeners who turned text on, and to
   the worship app.
8. **Reconnects.** Gemini closes a connection after about 10 minutes; the
   adapter reconnects with a resumption handle and the queue keeps playing
   meanwhile. The operator's language card shows "reconnecting" while it lasts.

### Delay, measured per listener

Every two seconds a mark travels with the audio. The phone reports when it
played the mark, and the server splits the delay into **translation** (the same
for everyone in that language) and **delivery** (the trip to that phone and its
playback buffer). The operator sees both, and a chart over the service. The
delay of Bluetooth headphones cannot be measured and the screen says so.

### Quick signals and messages

Signals ("please stand", …) and operator messages do not go through the speech
engine. They are translated as text, voiced in advance where voice is set up,
and sent on the realtime channel, so they arrive in about a second.

### Headphones (installed app only)

Translated sound must not play into the room from a phone's speaker. The
Android plugin `Listening` (`android/.../ListeningPlugin.java`, `Headphones.java`)
only reports: `headphones()` answers whether a wired, USB or Bluetooth output is
connected, and the event `headphonesChange` follows every change, including
Android's early warning that sound is about to move to the speaker. The page
decides (`src/lib/headphones.ts`, `client/src/listener/state.ts`): inside the
app, with the church setting `requireHeadphones` on (the default) and no
headphones, it starts no sound, pauses what plays, and resumes when they are
back if the person had asked for sound. The playback service stays up while
waiting, so this works with the screen locked. The phone adds `headphones` and
`heldForHeadphones` to its report; the server uses them only when the report
comes from the installed app (`listener-health.ts`).

In a browser or the installed web app nothing is asked, shown or measured, and
the line-out page does not take part. A later iOS app implements the same
plugin name, method and event (from the audio session's route), and the page
works unchanged.

## Realtime channel

`/api/live/ws` (WebSocket). Roles: `listener`, `line-out`, `operator`. The server
sends service state, language states, paragraphs, songs, signals, commands and
timing marks; phones send what they are doing (playing, visible, audio arriving,
playback delay) every few seconds and when something changes. The message shapes
are in `src/server/live/protocol.ts`.

## Data

SQLite tables: churches, accounts, passkeys, sessions, invitations, password
resets, church languages and settings, interface-string overrides, blocked
devices, device history, signals and their voice cues, listener diagnostics, and
the bridge's codes, pairings and tokens. What is and is not stored is in
`PRIVACY.md`.

## What is tested, and how

`npm run check` runs the typecheck (server and client), ESLint and the tests.
The tests drive the real server code with a mock engine and an in-memory audio
transport, so the whole live path runs without outside services. What has been
tried against the real services, and what has not, is listed in `PROGRESS.md`.
