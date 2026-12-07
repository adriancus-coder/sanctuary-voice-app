# Sanctuary Voice `next` — progress

One line per stage. Update at the end of every stage: status, commit SHAs, and
what is still unverified. Status values: **done** / **in progress** /
**not started** / **blocked**.

The authoritative stage definitions are **Prompt 0 — Project genesis** in
`docs/SPEC.md` (now recorded verbatim). The eight `NEXT-` stages below are those
stages. The earlier engine-test / drift work is preserved under *Prior work*.

## App build — canonical stages 1–8 (Prompt 0)

| # | Stage (marker) | Status | Commit(s) | Still unverified / notes |
|---|----------------|--------|-----------|--------------------------|
| 1 | NEXT-APP-FOUNDATION — layout, DB + migrations, church model, health, config, logging, errors, design tokens + base components, skills installed | **done** | `d515fd8` NEXT-SKILLS; `3bfa337` NEXT-APP-FOUNDATION; `90cd17d` NEXT-DESIGN-SYSTEM | — |
| 2 | NEXT-ACCOUNTS — team accounts, passkey-primary + password fallback, invitations, reset, revocable sessions, owner revoke | **done** (backend + full API, driven end-to-end in tests) | `418555f` NEXT-ACCOUNTS | Passkey crypto delegated to `@simplewebauthn` (fake verifier in tests, not real authenticator). Team UI screens (sign-in, invitation accept, team, settings) not built yet — folded into stage 4+ client work. Resend email send not exercised against the live API (MemoryMailer in tests). |
| 3 | NEXT-LIVE-AUDIO — live path, same-lang mute, reconnect + ~10 min limit, pacing (>4 s → 1.15×, >12 s → jump), text transcript, voice setting | **done** (core logic; mock-engine + in-memory transport tests) | `0ba43ce` NEXT-LIVE-AUDIO | LiveKit worker transport (`transport-livekit.ts`) written to the documented `@livekit/rtc-node` API but **NOT exercised** — package absent, no LiveKit creds here. No real engine end-to-end smoke in this session (no audio attached to the app-build session). Voice preset is wired through the engine options; church-setting surface pending stage 5 settings UI. |
| 4 | NEXT-LISTENER — screens 1–4 + "Începe în curând", permanent `/<slug>` QR, device codes, wake lock, low-bandwidth, listener-language addition, RTL | **done** (rendered + verified in a headless browser) | `NEXT-LISTENER` | Server-authoritative i18n (ro/nb/en/ru, English fallback, church overrides) with the **parity check now in `npm run check`**; choose/listen/read/song/waiting screens, device-code persistence, phone-language preselection, realtime + LiveKit-audio wiring, wake lock, "I have a problem". **Not verified for real**: audio playback and the QR print page (no LiveKit room/creds); low-bandwidth is a flag, not yet an audio-codec switch; generate-from-English for a new language is scaffolded (store + completeness check + English fallback) but **no machine translator is wired** and the owner-review UI is deferred to the team screens; RTL is handled by `dir`/logical CSS but not visually checked with a real RTL language. |
| 5 | NEXT-OPERATOR — screens 5–6, listeners panel, real per-listener delay (translation vs delivery split), remote actions, quick signals bypassing the engine | **done** (rendered and driven end to end in a headless browser with mock engine, transport, translator and voice) | `89b7611` NEXT-OPERATOR; `45f2a25` NEXT-AI-TEXT-VOICE; `99e5081` NEXT-OPERATOR-SIGNALS; `be2de59` NEXT-OPERATOR-DELAY; `cea54bd` NEXT-TEAM-STRINGS; `33c4f12` NEXT-LISTENER-STATE; `d9c77bb` NEXT-SINGLE-MIC; `1971dd7` NEXT-SERVICE-START-TIME; `8c5826b` NEXT-TEAM-QR; `3eda62f` NEXT-OPERATOR-SCREENS | Screen 5 (microphone select + meter, languages add/remove, Start, permanent QR + printable sheet) and screen 6 (running time, Stop with confirmation, quick signals + Alt mesaj + Anulează, cards, listeners table with filters, opened listener with cause/advice, delay split + chart, remote actions, name, history, block; listener limit and blocked phones) in ro/en/nb from the team catalog (parity in `npm run check`). Text translation and voice use Gemini through the Interactions API (`gemini-3.5-flash-lite`, `gemini-3.8-flash-lite-tts`), each verified once with a real call. **Not verified for real**: the operator's microphone reaching a LiveKit room (publish code written to the `livekit-client` API; no room reachable here — the screen shows its failure state and a retry); the delay with real audio (marks, clock alignment and the phone's report are covered by tests with a mock engine; the phone's jitter-buffer reading needs a real phone); cue playback and ducking on real phones (iOS ignores element volume, so lowering the translation is best-effort there); vibration; the print dialog. **Known limits**: low-bandwidth is still a flag on the phone, not a codec change; headphone (Bluetooth) delay is stated as not measurable; typed messages are refused (503) when no text translator is configured rather than sent untranslated; voice cues are stored as synthesized WAV in SQLite (fixed phrases, not recordings); two operator browsers both auto-send their microphone and the server keeps the first. Line-out card counts connected outputs (screen 7 comes in stage 7). |
| 6 | NEXT-WORSHIP-BRIDGE — translation side of the worship-app bridge (docs/BRIDGE.md in worship-app@dev) | **done** (wire driven by the worship app's own, unmodified client code; screens checked in a headless browser) | `993f223` NEXT-LISTENER-READ; `027a088` NEXT-WORSHIP-BRIDGE; `4480c05` NEXT-WORSHIP-SCREENS | Read from `adriancus-coder/worship-app@dev`: `docs/BRIDGE.md`, `lib/bridge/client.js`, `lib/bridge/index.js` and the bridge tests' mock (`tests/browser/fixtures/mock-sv.js`). Implemented: pairing code → `POST /api/bridge/pair`, `GET /api/bridge/events` (the church's single service, `live` while it runs), `POST /api/bridge/connect`, `/unpair`, `/exchange` (typed code), `/revoke`, `/status`; the Socket.IO `/bridge` namespace (`bridge.ready`, `translation.partial`, `translation.final` out; `setlist.sections`, `song.current` with `nextLabel` / `nextHash`, `song.clear` in). Songs: one text translation per section and language cached by hash, voice prepared ahead (first section of each song, then one step ahead) for languages that have listeners, screen 4 with the voice read once unless "Voce la cântări" is off, nothing for the song's own language. Listener screens 3 (read) and 4 (song) completed to spec on the way (`993f223`). Team: "Cântări" card on screen 6 and `/team/settings` (pairing code, connections, unpair, text switch) in ro/en/nb. **Decisions to know**: the wire is Socket.IO, so `socket.io` was added (its engine is fed `/socket.io/` upgrades by Fastify, because both would otherwise upgrade the same socket); a connected worship app counts as a consumer of **every** event language (the wire does not say which languages its screens show) unless the church turns "send text" off; the setlist does not carry the song language, so it is learned from the first `song.current` and remembered in memory (a first setlist after a restart is translated into one language too many, then trimmed); translated lyrics and voices live in memory only (voices capped at 48 MB) and are dropped when the service or the connection ends; song titles stay in the original language, section labels are translated; bridge tokens last 12 h, pairing codes 10 min, only their hashes are stored; the event id sent to the worship app is the church id. **Not verified for real**: a real worship-app deployment talking to a deployed instance over https (its client module was run here against a local server: pair, events, connect, status, socket, songs, speech text, revoke, unpair); real Gemini translation and voice for lyrics (mocks in tests; the two models were each verified with one real call in stage 5); the voice on real phones. **Gap found, not closed in this stage**: the pages behind the invitation and password-reset links (`/team/invite`, `/team/reset`) and a team-members screen do not exist in the client yet (API is complete). |
| 7 | NEXT-LINEOUT-PWA-ANDROID — line-out screen 7, PWA, Capacitor signed-APK workflow, Google sideload rules | **not started** | — | Signed APK / device behaviours need a real device + signing secrets. |
| 8 | NEXT-SHIP — render.yaml NEW service, .env.example, docs, cost per provider, test plan | **not started** | — | — |

## `npm run check`

Green: typecheck (server + client), eslint, **182 tests** (includes the i18n
string-parity checks: listener ro/nb/en/ru and team ro/en/nb).

## Prior work — engine test & drift (stages reconstructed from history)

| Marker | Commit | Note |
|--------|--------|------|
| NEXT-INIT | `3a31b07` | orphan `next`, TS on Node, ESLint, `npm run check` |
| NEXT-ENGINE-TEST | `cc6987c` | engine-agnostic benchmark harness + mock unit test |
| NEXT-ENGINE-REPORT | `be00cbe` | docs/ENGINE-TEST.md support table, method, provisional recommendation |
| NEXT-ENGINE-PROXY | `5ba2f02` | route engine WebSockets through the egress proxy; 30 s connect timeout |
| NEXT-ENGINE-RESULTS | `a6bb2bd` | live Gemini measurements (Azure blocked on 401 at the time) |
| NEXT-ENGINE-RESULTS-AZURE | `6ceaa89` | Azure Live Interpreter, first 6:00 only |
| NEXT-ENGINE-LAG | `4772104` | content-anchored lag metric + Gemini drift analysis |
| NEXT-SPEC | `5bd9e1d` | persisted docs/SPEC.md, docs/PROGRESS.md, CLAUDE.md (genesis prompt then flagged missing) |

Carried-forward engine-test gaps: Azure never run full-length or content-anchored
(lag cells `n/a¹`); engine choice leans Gemini on latency + fidelity. These do
not block the app build (Gemini is the decided engine).

## Open gaps carried forward (app build)

- **Genesis prompt / listener-language addition** — RESOLVED: both are now in
  `docs/SPEC.md` (Prompt 0), recovered verbatim from the app-build session's own
  transcript (not from `main` / `dev`).
- **Recordings on the branch** — `docs/samples/*.mp3` (engine benchmark samples)
  live on `next` from the engine-test track. Prompt 0 says never commit
  recordings; this session did not add them and does not rewrite that track's
  history, but flags them here.
- **Not yet verified for real**: LiveKit (tokens mint and sign, but no room
  contacted; worker transport unrun), the Gemini engine end-to-end from the app,
  Resend email, real passkey authenticators, and everything device-specific in
  stage 7.
