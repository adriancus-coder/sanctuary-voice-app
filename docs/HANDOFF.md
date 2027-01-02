# Handoff: `next`, 2026-12-13

**Branch rule (the owner's, 2027-01-01):** checked work goes to `main` through a
pull request, and `dev` is kept identical to it. The full rule is in `CLAUDE.md`.
The old app is preserved on `archive/main-old-app-2026-12` and
`archive/dev-old-app-2026-12`. The branch `next` is gone: where this document
says `next`, it is recording what happened there.

Status of the `next` branch at the end of 2026-12-13. The audit this refers to
is `AUDIT_NEXT.md` (in the project files, not in the repo; Romanian).

## 1. Where `next` stands

- Written against `next` at **`d03bc12`** (Merge PR #39). Later commits are not
  covered here.
- `npm run check`: **378 tests passing** (379 after #41, 406 after #42 and step 8, 433 after #49, 443 after #48, 453 after #50, 459 after #51, 464 with #53, 494 with #54, 506 with #55, 509 with #56, 524 with #57, 536 with #58, 560 with the team subdomain), 0 failing (typecheck, lint, tests).
  CI runs the same check on every PR to `dev` (`.github/workflows/check.yml`).
- Until 2026-12-14 `main` and `dev` held the old app and were not touched;
  `next` shares no history with it. On 2026-12-14 the old `main` was archived
  as the branch `archive/main-old-app-2026-12` and the old `dev` as the branch
  `archive/dev-old-app-2026-12`, and `main` and `dev` were pointed at this app.

### PRs merged into `next` today

| PR | What |
|----|------|
| 19 | Quick signals and "Alt mesaj" played as audio on listeners' phones, over the translation |
| 20 | "Repară întârzierea": one-tap remote fix for a too-high delay; jump-to-live empties the queue (C3) |
| 22 | Listeners choose the translation voice: two fixed voices, woman (Kore, default) and man (Charon). **Reversed on 2026-12-28 by GEMINI-SAVE**: the team chooses, per language |
| 24 | Listener screen stays on (wake lock, re-acquired; iOS < 16.4 fallback) |
| 25 | Speech translation pauses while a song is on screen, resumes 3 s after it clears (1.5 s since #49); song title translated (H9) |
| 26 | Headphones: "Pune-ți căștile" / "Am căștile puse" confirmation before first sound (browser/iPhone) |
| 27 | CodeRabbit config: no "Review skipped" comments |
| 28 | Audit quick wins: `worship` role removed from the ws, event-language validation, `maxPayload` 16 KiB, security headers, source maps not served, client pong timeout, listener audio and operator auto-reconnect, CI, `npm audit fix` |
| 29 | Live audio pumped by the wall clock, not by a drifting `setInterval` (H4) |
| 30 | Live pipeline 1: start recovery with retries, cancellation, 45 s grace period, listener ws ticket (C1, C2, C4, H1, H13) |
| 31 | Live pipeline 2: Gemini reconnect without limit + 3 s audio cap + context compression; LiveKit worker rejoin + standby mic; operator mic auto-recovery (C5, H7, C6) |
| 32 | Team alert when a language keeps failing to reconnect; stream cap made visible, self-admitting and configurable |
| 33 | Headphones confirmation asked again after every page reload (also a team-sent reload); a plain audio reconnect does not re-ask |
| 34 | Team page, Ascultători card: "reconnect everyone with sound on" and "reload everyone" (with confirmation); each phone waits a random moment up to 5 s; line-out outputs untouched |
| 36 | Add a translation language while the service runs (`POST /api/team/languages`, owner or operator); open phones get the new list; removing a language is only possible before Start |
| 37 | Phase 2: silence filter (H11) and speaker languages (H10) |
| 38 | Phase 2: per-church religious glossary at `/team/glossary`, 50-term starter set, used in every translation prompt (H8) |
| 39 | Listener app in the language the listener chose: 26 built in, others generated once by the text model and cached, RTL for Arabic and Persian |
| 41 | Listener UI/UX inspection 1–7: signal banner fits long text, reading screen follows text + "to the new text", RTL switch, loading/weak-connection text, team-message sheet scroll + focus, 44 px pill, switch/placeholder contrast (`--sv-text-muted`), no negative tracking on non-Latin scripts, choose prompt from the church's languages |
| 42 | Operator monitor: "Ascultă traducerea" card on the live screen; hear one running stream (language + voice) in the operator's browser, volume 0–400 % (+12 dB), limiter, local mute, auto re-attach; hidden subscribe-only token `GET /api/live/monitor-token`, never a consumer or listener |
| 43 | UI/UX step 8: team pages at 320–360 px (two-row top bar, 44 px language switch and language chips, inline forms no longer overflow); operator status bar while live (state, listener count, alerts: link lost, this device's mic not sent / silent > 20 s, language down or waiting for a place, phones with problems; each links to its card); code splitting per app (listener / team / line-out / style guide) and LiveKit loaded only when sound is needed |
| 44 | Redesign, first two screens (Adrian approved the preview): listener main screen (church + language pill on one line, live/reconnecting state in one place above the bars, voice as two pills Femeie/Bărbat, quieter footer); operator live screen (heading, stop button and status-bar alerts in one sticky card; on a phone it folds to one line once scrolled). Existing tokens and strings only |
| 45 | Screens from Adrian's mockup: listener choose-language (church mark, language cards in a 2-column grid with code badges, headphones hint) and live screen (round play/pause between mirrored voice bars, live-text card with the newest lines, device chip); operator live (quick signals as warm tiles with icons, translation languages as tiles with listener counts); operator before-start screen needs ~20 % less scrolling (long notes folded under "Mai multe detalii", chips share rows, compact actions, chip x keeps a 44 px tap area). New key `help.more` (team en/ro/nb); `speaker.add` shortened. No new listener strings |
| 46 | Listener link + QR on the operator's live screen ("Link pentru participanți": address, copy, QR in place, print sheet in a new tab so the live page stays open); same compact card before Start. Operator page lighter: listener limit + blocked phones in Settings (live keeps only the folded blocked list, to undo a mistaken block), speaker's language editor in Settings (before Start shows one line + "Schimbă în Setări"), song switches (send text / pause at songs) only in Settings → worship app (they were shown twice). New team keys `qr.liveTitle`, `speaker.summary`, `speaker.change` (en/ro/nb) |
| 47 | Listener guided help + translated chat with the team (section 8). "Am o problemă" opens a guide: tap the issue or describe it (AI sorts it), one real fix at a time from the phone's own state, then "Scrie echipei": a chat in the listener's language, read by the team translated, answers translated back. Team side: list note + issue, fixes tried and conversation in the opened listener; "Mark resolved" closes it. 43 new listener strings (all 26 locales), 24 team keys (en/ro/nb) |
| 49 | Songs (2026-12-14): the section being sung is asked for again (each missing language alone, after 1/3/8 s) when its lyrics translation failed, instead of listeners seeing nothing while the speech is paused; log line `song section not translated yet`. Speech resumes 1.5 s after a song is cleared (was 3 s) |
| 50 | Visual refresh of listener, line-out and team pages, flags with the church setting "Arată steaguri la limbi", desktop layout for the team pages from 68rem (app bar, hero before Start, 44rem column on the other pages). See section 10 |
| 51 | Desktop layout for the other three team tabs, from 68rem: Echipă, Glosar and Setări get the shared hero panel and cards in columns (people as aligned rows with the invitation beside them; glossary as a table with a side column; settings with a section list and two balanced columns). A listener realtime test that failed about one run in ten is fixed. See section 11 |
| 52 | The first team tab is labelled "Live" (ro / en / nb) instead of "Traducere" / "Translation" / "Oversettelse"; only the string `nav.translate`. |
| 53 | Listener, text on: the text is the screen (no card, Literata in seven sizes with a larger default, compact bar with the small play / stop button, "Opțiuni" sheet for everything secondary, songs at the reading size, side column in landscape). Section 12. |
| 54 | Front page at `/`: the old site's landing page (same look) with every text rewritten for this app, in ro / nb / en / ru, as its own build entry; `/listen` is now the listener app without a church; optional `CONTACT_EMAIL`. Into `dev`. |
| 48 | Operator microphone sound processing: folded "Procesare sunet" on the Microphone card (before Start and live): gain −12…+24 dB, noise reduction (browser / voice isolation where supported), low-cut filter, noise gate, compressor, limiter, echo cancellation, auto gain, input + sent meters, recommended preset and reset. Defaults change nothing. See section 9 |

## 2. Audit items: status

Legend: **fixed**, **partly** (what is missing is said), **open**.

| Id | Status | Notes |
|----|--------|-------|
| C1 | fixed | No `worship` role on the ws (#28); languages must be event languages (#28); listener ws needs a signed ticket from `/listen`, per device, 12 h (#30); stream cap per church, default 16, `LIVE_MAX_SESSIONS`, over-cap streams wait visibly and start when a place frees (#30, #32). Edge case: see section 4. |
| C2 | fixed | A failed start cleans up, tells the team ("nu pornește, reîncerc singur") and retries after 2/5/15/30 s (#30). |
| C3 | fixed | Jump-to-live drops the queued audio (#20). |
| C4 | fixed | A start still in flight when the last listener leaves closes what it opened; no orphan Gemini session or LiveKit track (#30). |
| C5 | fixed | Gemini reconnects forever with backoff and jitter; team row shows "traducerea e căzută" after 3 failures in a row; pending audio capped at 3 s, oldest dropped (#31, #32). |
| C6 | fixed | Server worker rejoins the room and republishes tracks on `Disconnected`; a second operator mic is promoted when the first ends; the operator's browser retries by itself and recovers an unplugged input (#31). |
| C7 | fixed | Listener rejoins LiveKit with a fresh grant on `disconnected`, with a banner (#28). |
| H1 | fixed | 45 s grace period before a language with no listeners stops (#30). |
| H2 | partly | Client side only: the client drops a socket with no `pong` in 10 s and reconnects (#28). The server still does not ping or terminate dead sockets. |
| H3 | partly | `maxPayload` 16 KiB (#28). No per-connection message rate limit. |
| H4 | fixed | Pump driven by elapsed wall-clock time (#29). |
| H5 | open | Time-stretch still runs on the main thread; CPU not measured. |
| H6 | fixed | Operator sees "link lost" when its realtime channel drops (#28). |
| H7 | partly | Context compression is requested and dropped automatically if the server refuses it (#31). Whether `gemini-4-live-translate` accepts it is unconfirmed; a 2–3 h run has not been done. |
| H8 | partly | Church glossary in SQLite, edited on Settings → Glosar, starter set of 50 terms (ro/en/nb/ru); in every text prompt (signals, "Alt mesaj", songs) and sent as the live `systemInstruction` (#38). Google documents Live Translate as taking no instructions, so whether the live path honours it is unconfirmed. |
| H9 | fixed | Speech translation pauses during songs from the worship app (#25). |
| H10 | fixed | Per-church speaker languages, usual one first ("Limba vorbitorului" card before Start, owner; default ro, nb). The first mutes its own target from the start; a listed language is followed at once, an unlisted one after 3 s of steady detection. Applies to a running service at once. Gemini has no source-language field, so the engine itself still auto-detects. |
| H11 | partly | Output turns (audio, text, source text) starting after 15 s of mic under -50 dBFS are dropped and logged (`silence filter: dropped ...`); `LIVE_SILENCE_THRESHOLD_DB`, `LIVE_SILENCE_HOLD_MS` (0 = off); mic level logged every minute. Tested with fakes only; threshold not yet calibrated on a real church mic. Invented output in the first 15 s of a pause, and loud non-speech (organ), still pass. |
| H12 | fixed | CI runs `npm ci && npm run check` on PRs to `dev` (#28; to `next` until 2026-12-14). |
| H13 | partly | Server failure paths are tested (MockEngine/MockTransport failures, fake Gemini socket, fake LiveKit rtc module). Client tests are few: `RealtimeClient`, fix outcomes, mic backoff. The mic recovery itself, `addToFlow` and the headphones logic have no tests. |
| H14 | open | 2–3 h endurance run with memory monitoring not done. |

## 3. Still to do

### Phase 2: audio and translation: done, with caveats
The three Phase 2 items are merged (#37, #38). What is not proven yet:
- **Glossary (H8):** sure on the text paths (signals, "Alt mesaj", songs).
  On live speech it is sent as `systemInstruction`, but Google documents Live
  Translate as taking no instructions, so its effect there is unconfirmed.
- **Speaker language (H10):** the setting drives the "speaker speaks your
  language" mutes; Gemini has no source-language field, so the model itself
  still auto-detects.
- **Silence filter (H11):** -50 dBFS / 15 s is untuned for a real room;
  calibrate from the `microphone level over the last minute` log lines.
- **Listener languages (#39):** the 22 new built-in catalogs and any
  model-generated ones have not been read by native speakers.

Left from the audit's Phase 2 list: measure CPU of the pump and DSP, move to
`worker_threads` if tight (H5); a real low-bandwidth mode (codec/bitrate), now
only a flag.

### Phase 3: UI/UX
- Listener inspection points 1–7 done in #41. New listener keys (`read.toNewText`, `app.loading`, `weak.note`, `read.area`, `choose.prompt`) are English for a church's already-generated languages until those are generated again.
- Step 8 done in #43. Script+CSS a page downloads before its first screen (production build): listener 104 KB (was ~840 KB, one 779 KB bundle), team 166 KB, line-out 63 KB, style guide 46 KB; `livekit-client` (635 KB) loads when a listener picks a language, or when the operator's microphone or monitor first joins. Status bar limits: the mic alerts know only *this* device's microphone (another device may be sending); no alert yet for the worship app disconnecting or for a language with listeners but no stream.
- Redesign: listener choose + live, operator live and before-start follow Adrian's mockup (#44, #45). Left out on purpose: a latency figure on the listener screen (the phone measures none), a voice dropdown (two pills kept). #50 gives every screen the same look and adds flags, by Adrian's request, with a church setting to turn them off (section 10); #51 gives the Echipă, Glosar and Setări tabs the desktop layout of the Traducere tab (section 11). The first team tab, "Traducere" in these notes, is labelled "Live" in ro / en / nb since NEXT-TAB-NAME (string `nav.translate` only; the route `/team` and every other text are unchanged).
- Operator page review (#46): kept on the operator page because they are used during a service: mic, quick signals and "Alt mesaj", translation languages (+ add mid-service, "Repară întârzierea"), listener link/QR, monitor, songs (current song, "Reia acum"/"Pune pauză"), line-out status, listeners (+ reconnect/reload all, blocked phones folded). Open judgement calls: hide the Line-out and Songs cards when the church uses neither; whether the speaker's language needs a quick switch on the live screen (today it is only before Start / in Settings). Opening Settings during a service leaves the live page (full page load) and the operator mic reconnects on return.
- Optional projector / TV subtitle page.

### Other open audit items
- H2 server side (ping, terminate dead sockets) and H3 message rate limit.
- H14 endurance run before the first real service; first real test from `docs/TEST-PLAN.md`.
- Engine production code lives in `src/engine-test/`; should move to `src/server/engine/`.
- `routeGlobalAgentThroughProxy()` changes the global Node agent per session.
- `docs/samples/*.mp3` (3.7 MB of recordings) committed in this app's history.
- Realtime message types duplicated between server and client; a shared `src/lib/protocol.ts` would prevent drift.
- ws `name` query lets a listener pick its own label; no `Origin` check on the ws; the operator ws does not recheck the session after opening.
- `npm audit`: two dev-tool-only warnings left (`tar` under `@capacitor/cli`, `css-what` under `@preact/preset-vite`); fixing needs `--force` major bumps.
- `render.yaml` sets a deploy on every commit of its branch (`main`), and a deploy restarts the instance: a push during a service cuts it.

## 4. Known edge case on C1

Blocking a device sends that phone a `reload`, and every new ws connection
checks the blocklist, ticket or not. But blocking does **not** close a socket
that is already open: a modified client that ignores the reload stays
connected (and keeps its LiveKit audio grant) until it disconnects. Fix: on
block, close the device's open sockets in the hub.

## 5. Listener app language (#39)

The whole listener app follows the language the person picked, and switches
when they pick another.

- **Built in (26):** ro, nb, en, ru plus es, pt, fr, de, it, nl, sv, da, fi,
  pl, uk, hu, cs, sk, bg, el, tr, ar, fa, zh (Simplified), ko, ja, in
  `src/i18n/locales/`. Regional codes use their base (`pt-br` → pt);
  `zh-tw`/`zh-hant` do not (other script). The parity test fails a catalog
  that misses a key, a placeholder or the " — " split, or that still shows a
  whole English sentence.
- **Any other language** the church offers: translated once per church by the
  text model (`server/i18n/generate.ts`, glossary applied) when the team adds
  it, or at the first listener request; kept in `interface_string` as
  unreviewed drafts and served to listeners. A string that loses its
  placeholder stays English. Until it is ready `/api/i18n/:lang` answers
  English with `pending: true` and the app asks again (2 s … 30 s) and swaps
  whole. Only the church's own languages are ever generated. After a failure
  the next try waits a minute.
- **Never blank:** English is compiled into the client; a failed or slow
  request keeps the current language on screen.
- **Right-to-left:** ar, fa (built in) and he, ur, ps, ckb, yi, dv, sd, ug
  set `dir="rtl"`; the listener CSS uses logical properties.
- Not verified: the model-generated strings (no Gemini key here); the 22 new
  catalogs were written without a native speaker's review.

## 6. Operator monitor (#42)

- `GET /api/live/monitor-token` (any team member): LiveKit grant subscribe-only and `hidden`, identity `monitor-<account>-<random>`. The monitor opens no `/api/live/ws`, so it never starts or keeps a stream, is not counted as a listener, and gets no room commands.
- Only running streams are offered (`active` in the snapshot). A chosen stream that stops stays chosen and plays again by itself when it runs again.
- Chain in `client/src/team/monitor.ts`: gain (`gainOf`) → DynamicsCompressor limiter (`LIMITER`: −6 dB, 20:1, 3 ms / 150 ms) → analyser → mute → destination, own `AudioContext` unlocked in the headphones tap. A muted `<audio>` element also plays the track (Chrome delivers remote WebRTC audio to Web Audio only then).
- Not verified: no real sound played here (no LiveKit credentials); iOS Safari with the silent switch may mute Web Audio.

## 7. Test server and what is not verified

- The test server is **dev.sanctuaryvoice.com** and runs `dev`. No Render
  service deploys the retired `next` branch any more. `render.yaml` describes
  production (`branch: main`, the domain `sanctuaryvoice.com`).
- Nothing above has run against real Gemini Live or LiveKit Cloud yet; there
  are no credentials in the development environment. All of it is covered
  only by unit tests with fakes.
- The Render deploy could not be seen from here; whether the test server runs
  `d03bc12` is not confirmed.

## 8. Listener guided help and chat (#47)

- Shared plan: `src/lib/help.ts` (`HELP_ISSUES`, `HELP_STEPS`, `helpSteps(issue, view)`). The steps are worked out on the phone from its own state (connected, running, song pause, muted, capped, language active, headphones hold, playing, weak, text on, language count): instant, free, works offline. Only real features: start sound, test sound, reconnect, reload, choose language, show text; the rest explain a known state. The listener's "low bandwidth" flag is not offered: on the phone it only labels the state, it changes nothing.
- Realtime (listener role only): `help` (issue, tried, solved, escalated), `chat` (id + text ≤ 500, answered by `chat-ack`), `triage` (text ≤ 300, answered by `triage` with an issue or null). Team replies stay the existing `POST /api/live/message` (now also recorded in the conversation).
- AI: `src/server/ai/help-triage.ts`, same model as the text translator, structured output limited to the issue enum, so the description cannot make it say anything else. Translation of listener messages: new kind `chat` in `text.ts`, done lazily when a team member opens the listener (`GET /api/live/listeners/:device?lang=ro|en|nb`), once per message and language.
- Limits (`HelpDesk`, `src/server/live/help-desk.ts`): chat 10 per phone per 5 min, 2 s apart, 300 per church per hour; AI sorting 3 per phone per 10 min, 60 per church per hour. Without `GEMINI_API_KEY` sorting answers null (the phone goes to the team with the description ready) and messages show as written.
- Memory only: a church's conversations are dropped at Stop, an idle one after 6 h, at most 40 messages per phone and 500 phones per church.
- Not verified: the AI sorting and the translation have not run against real Gemini; a church language generated before #47 shows the 43 new strings in English until it is generated again (same as after #41).

## 9. Operator microphone sound processing

- Rules and defaults: `client/src/team/mic-processing.ts` (tested); audio: `client/src/team/mic.ts`; panel: `client/src/team/MicProcessing.tsx` on the Microphone card (`MicCard` in `Before.tsx`, used before Start and live). On the card, not in Settings: it belongs to this computer's input and is judged by the meters, sometimes during the service. Saved in `localStorage` (`sv.team.micProcessing`), per browser, not per church.
- Defaults: everything off, gain 0 dB. Then the raw track is sent exactly as before this change. "Recomandat pentru microfon în sală" sets: browser noise suppression, low-cut 80 Hz, compressor, limiter. Never applied by itself.
- Browser processing (`noiseSuppression`, `voiceIsolation` only where `getSupportedConstraints()` lists it, `echoCancellation`, `autoGainControl`) is asked at capture: changing it captures again (short gap, same path as choosing another microphone).
- Our chain, changed live: gain → high-pass (Biquad, Q 0.707) → noise gate (AudioWorklet built from a Blob string, `gate-worklet.ts`; closes to −30 dB, not silence, after 400 ms 6 dB under the threshold) → compressor (−24 dB, 3:1, knee 12) → limiter (−3 dB, 20:1; forced on with any boost) → MediaStreamDestination. While the chain is on and its AudioContext runs, the destination track is sent; otherwise the raw track. Raw ↔ processed is swapped in place with `LocalAudioTrack.replaceTrack(…, { userProvidedTrack: true })`. Any tap on the page resumes a suspended context.
- The main meter shows what is sent (post-chain); the panel also shows the input level, limiter reduction and gate state. Note: the server silence filter (H11, −50 dB for 15 s) sees the processed sound, so a strong gate or negative gain can make it pause sooner.
- Not verified: never sent through real LiveKit or heard by Gemini; checked only in headless Chromium with a fake microphone (chain runs, gate loads, no console errors). Effect on recognition quality of each processor is untested; Safari/iOS untested.

## 10. Visual refresh and desktop team layout (#50)

Looks and layout only: no behaviour
change, no reworded text. The one data change is the flags setting.

- **Tokens** (`client/src/styles/tokens.css`, both themes): `--sv-hairline`, `--sv-surface-raised`, `--sv-raise`, `--sv-accent-tint`, `--sv-on-accent-tint`, `--sv-glow`, `--sv-glow-ring`, `--sv-glow-ring-wide`. Cards and tiles use hairline + raised surface; the selected or primary element uses the amber tint, outline and glow. The style guide (`/design`) shows surfaces, the mark, every flag and every icon.
- **Brand mark**: `client/src/ui/BrandMark.tsx` (inline SVG, decorative). Team header, app bar, listener headers, line-out label, above the sign-in cards on a desktop.
- **Flags**: `src/lib/flags.ts` is the one mapping (`flagFor(code)`, `flagBadge(code)`; tested), `client/src/ui/Flag.tsx` holds the 39 inline SVG drawings. No flag, so a neutral badge with the code: `ar`, `fa`, `zh-tw` / `zh-hk` / `zh-hant`, and any unknown code. Choices that are judgement calls: `en` → United Kingdom (`en-us` → United States), `pt` → Portugal (`pt-br` → Brazil), `es` → Spain, `zh` → China, `ru` → Russia. Flags are `aria-hidden`; the language name stays the label.
- **Setting** "Arată steaguri la limbi" (Settings → Ascultare, owner): `church_settings.show_flags` (migration 13, default 1), `showFlags` in `PATCH /api/team/settings` and in `GET /api/churches/:slug`. Off: every language shows its code badge, on listener, line-out and team pages. The team pages read it once per page load (`client/src/team/flags.ts`).
- **Listener** (`listener/Screens.tsx`, `listener.css`): language tiles with flags, two columns, one under 21.25rem; the highlighted tile is the remembered or phone language; glow ring and bars run only while `.lv-stage.is-playing`, none with reduced motion; option rows with icons (`OptionRow`); text in a card; sticky bottom bar with the device code and "Am o problemă". The live dot no longer pulses. The status pill shows the connection state only: the phone has no measured delay to show. No listener string was added.
- **Team cards**: `Card` takes `icon`; every card header has an icon tile. `LevelMeter` takes `segments` (one `role="meter"`, CSS mask): 24 segments for the microphone and the two "Procesare sunet" meters; the monitor and line-out meters stay continuous. Translation languages are tiles with flag, name and a pill ("în așteptare" / "n ascultători").
- **Desktop, from 68rem** (`team.css`; below that nothing changed): `TeamBar.tsx` app bar on Operator, Settings (which holds the "your sign-in" card), Members and Glossary (the old `.tm-top` is hidden there); `useWide.ts` (matchMedia) lets `Before.tsx` render the hero (`.tm-hero`, a `data-theme="dark"` panel inside the light page) and three cards in a row; the other pages were a 44rem column until #51 (section 11). Crossing 68rem while the page is open remounts the before-start cards.
- **Hero facts** come from state already on the page: this device's microphone (signal / silent / not allowed), the number of translation languages, the speaker's languages. They are a summary, not a gate: Start works as before.
- New team strings (ro/en/nb): `nav.label`, `nav.translate`, `nav.team`, `start.hint`, `ready.mic.ok|silent|off`, `ready.languages.none`, `count.languages.*`, `settings.showFlags`, `settings.showFlagsHint`.
- Fixed on the way: `.tm-help` was defined twice in `team.css`, which drew a stray line under "Mai multe detalii" in cards.
- Checked: every changed screen in headless Chromium at 390, 768 and 1440 px (320 px for the listener's first screens), Romanian plus English, Norwegian, German or Arabic; no horizontal scroll, no clipped text. Known and left: on the Members page the radio and checkbox inputs are small but sit inside 44 px labels; the listener's bottom bar wraps to two rows in German at 390 px.
- Not verified: the glow and bars with real audio (no LiveKit here); the bottom bar with the iOS safe area and in the Android app; the masked segmented meter in Safari; the flags on Windows and on an old Android WebView; the desktop layout in Safari, Firefox and Edge; a real microphone behind the hero facts.

## 11. Desktop layout for Echipă, Glosar and Setări (#51)

From 68rem up; below that the three pages are as they were (compared pixel for
pixel at 390 and 768 px, owner and operator). Layout and look only.

- **Shared hero**: `client/src/team/Hero.tsx` (`title`, optional `state` pill, `sub` line, `facts` with an icon and a tone, optional action as children; `size="stage"` is the page before Start with its large glowing button, the default `page` is lower). `Before.tsx` uses it through `StartHero`. Every fact comes from data the page has already loaded.
- **Pages**: Members, Glossary and Settings use `main.tm.tm--stage` (75rem from 68rem, 36rem below; `.tm--narrow` is gone) and `useWide()` to draw the hero instead of the small heading. Their column wrappers (`.tm-cols`, `.tm-settings`, `.tm-settings__cards`, `.tm-settings__item`) are `display: contents` below 68rem, so the phone page is the same single column of cards.
- **Echipă** (`Members.tsx`): facts are the number of people and, for an owner, the invitations still waiting (shown only when there is at least one; an operator's page does not load invitations). The hero's "Invită pe cineva" scrolls the invitation card (`#invite`) into view and focuses its email field. The people list is the same `<ul>`, laid out with CSS subgrid as aligned columns (name, email, role and sign-in, "Administrează"); the column names are a row for the eye only (`aria-hidden`, existing strings). Without subgrid support the rows stay stacked. The invitation card is sticky. An operator has no action and the list takes the full width.
- **Glosar** (`Glossary.tsx`): the fact is the number of terms; the hero's add action opens the empty form and focuses it, and the in-card add button is not drawn on a desktop (the starter-terms button stays in the card). On a desktop the terms are a real `<table>` (one column per glossary language, the note under the term, "Modifică" / "Șterge" at the row end) in `.tm-tablewrap`, which scrolls sideways when the table is wider than the card; the first column and the actions are sticky and get a soft edge only while it scrolls (`is-scrolling`, a ResizeObserver). Four languages fit without scrolling from 1366 px. The edit form and the delete question are full-width rows that do not scroll away (`100cqw`). The phone keeps the list.
- **Setări** (`Settings.tsx`, `SectionNav.tsx`): no facts, no action. The section list has one link per card, in the page's order, named as the cards are; it is sticky and marks the section in view (`src/lib/section-in-view.ts`, tested: the first section in page order at least half on screen). The cards are CSS multi-column (`columns: 2`), which balances the two columns and keeps the order down the first column and then the second; each card sits in a `.tm-settings__item` that carries the space under it as padding (a margin is dropped at a column break). The line-out links span both columns (`Item wide`). Anchors: every card keeps its id; arriving on `/team/settings#worship` (linked from the Songs card) or `#line-out` the section is brought to the top and held there for up to 3 s while the cards above it load, until the reader scrolls or clicks. That landing help runs on a desktop only.
- **Known and accepted**: opening something in a settings card (a QR code, "Mai multe detalii") changes its height and the browser rebalances the columns, so a card can move to the other column. With two columns the "section in view" is the first of the cards on screen; a short card in the second column is marked when its link is used, not by scrolling.
- New team strings (ro/en/nb): `count.people.*`, `count.invitationsWaiting.*`, `settings.sections`.
- **Realtime client fix**: `RealtimeClient` closed its socket from the socket's own `error` event; closing a socket that is still connecting reports another error at once in Node, so the handler recursed until the stack overflowed. That made `client/src/listener/realtime.test.ts` fail about one run in ten. The handler is now `{ once: true }`; 45 runs in a row passed.
- Checked: the three pages in headless Chromium at 390, 768, 1366, 1440 and 1920 px, Romanian and English, as owner and as operator; interactions driven (invite, manage, stop access, add / edit / delete a term, table scroll with six languages, section links, anchor landing).
- Not verified: any browser other than Chromium (multi-column balancing, subgrid, sticky table columns, container query units); a real desktop at its own zoom and font settings; a glossary of several hundred terms.

## 12. Listener reading screen: the text first (#53)

Applies when a listener has text on (`S.showText`); with text off the listening
screen is as it was (compared pixel for pixel). All in
`client/src/listener/Screens.tsx` and `listener.css`.

- **Layout** (`Read`): a one-line header (`.lv-readhead`: the church, "live" under it, the size control `.lv-sizer`; the mark is hidden up to 22.5rem), the text straight on the page (`.lv-flow`, no card; a short fade at the top edge), and the compact bar (`.lv-readbar`). The "reconnecting" line (`AudioBreak`) still takes a row under the header only while the audio link is down.
- **Reading size**: `src/lib/reading-size.ts` (tested): seven sizes, 1.25rem to 2.5rem, default 1.625rem (was 1.35rem); the stored step keeps its range, -2 to 4, so a phone's remembered choice still means "two larger than default". `Read` sets `--lv-read-size` on the page; the flow and the song text use it. Line height 1.5. Colours: earlier paragraphs `--sv-text-muted` (7.9:1 on the page), the current one `--sv-text` (white), the fresh part `--sv-accent`.
- **Long words**: `hyphens: auto` on the reading text with `hyphenate-limit-chars: 12 4 4` (9 from the 2rem size, class `is-hyphenated`), so a compound too long for the line is divided at a syllable where the browser has the language; `overflow-wrap: anywhere` remains the fallback. A break after an existing hyphen ("v-am", "să-și") is the browser's ordinary behaviour and was left.
- **Following** (`Flow`): unchanged rule (follow unless the person scrolled more than 80 px from the end; one button, `read.toNewText`, returns to the end). Added: the text also returns to its end, while following, when a font finishes loading (`document.fonts` `loadingdone`; the reading font is fetched only when the first words need it) and when the reading area changes size (a `ResizeObserver`: the phone turned, a line appearing above the bar). The return button stands over a fade (`.lv-flowwrap.is-away::after`), not over the words.
- **Play / stop**: `playState(muted)` and `PlayButton` are the only place the control's icon, name and action are decided; the large button on the listening screen and the small one in the bar (48 px, class `lv-readbar__play`) are the same component. **Any rule for the play button goes there and then holds for both.** The bar's five voice bars are active only when `sounding` (playing, not waiting for a tap, not muted). "Tap here to hear" and "connect headphones" are a line of words above the button row (`.lv-readbar__notice`).
- **"Opțiuni"** (`Options`, `OptionsButton`): a sheet in the help's frame (`.lv-help .lv-options`), opened from the bar. It renders `OptionRows` and `PhoneAndHelp`, the same components the listening screen renders inline, plus a "choose language" row (the reading screen has no language pill). Focus goes to its title and back to the control; Escape and a tap beside it close it; "Am o problemă" closes it and opens the help. Where the bar is at most 21.5rem wide (a 320 px phone) the control is the picture alone, with the word as its accessible name. New listener string `read.options` in all 26 catalogs. A language a church added outside the 26 shows the English word until its strings are generated again.
- **Songs**: `Song` takes `reading`: left-aligned, the section at the reading size, title and "next" small, no own voice switch (it is in "Opțiuni").
- **Landscape** (`orientation: landscape`, height up to 30rem, width from 36rem): the page is a grid; header and bar stand in a 12.5rem column at the side, the text takes the full height, page width up to 54rem. The header spans into the flexible row on purpose, so the first row is only as tall as the "reconnecting" line.
- **No longer used** (left in the catalogs): `read.hideText`, `read.listeningIn`.
- Checked: headless Chromium at 320x640, 390x844, 430x932, 844x390 and 667x375; Romanian, Russian, Norwegian; smallest, default and largest size; flowing text, reading back, "Opțiuni", a song, text off. Arabic (right to left) at 390x844 and 844x390: the layout mirrors, the side column stands on the left. Behaviour driven: the seven steps and their memory across a reload, following, reading back and returning, turning the phone while following and while reading back, "Opțiuni" (focus, Escape, tap outside, voice, help, text off), a song.
- Not verified: a real phone (the size at arm's length; Safari's hyphenation, top fade and landscape grid); the voice bars with real sound (the test environment cannot reach the audio room, so the bar was only seen in its "tap here to hear" state); the reading face has no Arabic letters, so Arabic text is set in the phone's own font, as before.

## 13. Front page at `/` (#54)

Before this, `/` opened the listener app with no church (its "scan the code"
screen). Now `/` is the front page and that screen is at `/listen`.

- **Where it is**: the template `client/front.html`; its script and styles in `client/src/front/`; the texts in `src/i18n/front-catalog.ts` (ro, nb, en, ru; the type and `front-catalog.test.ts` keep them in step); language choice and filling in `src/lib/front-page.ts`; the route in `src/server/routes/front.ts`. `vite.config.ts` builds it as a second entry beside the app's shell, so neither loads the other's files (front page: about 29 kB of script and styles, plus its fonts).
- **Look**: the old site's landing page, from `public/landing.html`, `landing.css` and `landing.js` on `archive/main-old-app-2026-12`. That is the only thing taken from the old app. Same layout, sections, colours, type and illustrations. Different on purpose: Spectral, Albert Sans and IBM Plex Mono are served from this site (`@fontsource`), not from Google; Albert Sans has no Cyrillic, so Russian text is set in Golos Text; small gold text on the light sections is `--acc-ink` `#85600F` (the old `#C8932F` was 2.4:1), and the card's small grey line and the field's placeholder are darker, all now at least 4.5:1; sections are hidden for the reveal effect only once the script is known to run.
- **Sections, old subject to new**: hero (captions on every screen → sound in each person's headphones; the drawn phone now shows NO, EN and RU); three facts (under a second, four modes, offline songs → a second or two, four languages, one QR code); order of service (create the service → sign in with a passkey and check the sound; QR; just speak); six cards (captions, glossary, songs, main screen, operator roles, fails gracefully → sound in headphones, optional text, glossary, line-out, the operator sees every listener, browser or app); "four ways to translate" (speaking modes → the four listening languages, same chips and panel); songs (library, keyboard, clicker → lyrics from the worship app, translated, read once); join (service code → church address); for churches.
- **Removed**: the four speaking modes, the projector / main screen, the song library with keyboard keys and clicker, "Admin login", the two demo links, the next-service banner (the new app has no such list), every "under a second". The page says the translation is "a second or two" behind; a test refuses faster claims in any of the four languages.
- **Language**: `?lang=` first, then `Accept-Language` (`nb`, `no` and `nn` are Norwegian; `ro` and `mo` Romanian), then English. The switch links are plain `/?lang=xx` links; the script stores the choice (`localStorage`, `sv:front-lang`), and the page's first script sends a returning visitor to it. Responses carry `Vary: Accept-Language, X-Requested-With` and `Cache-Control: no-cache`; the four filled pages are kept in memory.
- **Installed app**: a request at `/` whose `X-Requested-With` is the Android app's id gets the app's shell, as before, and none of the page's files. Any other installed app (a home-screen app, or a web view that does not send the header) is caught by the page's first script: with a church remembered (`sv:last-church`, the listener app's own key; a test holds the two together) it goes there, otherwise to `/listen`. In that second case the page's script and styles are fetched once before it leaves.
- **Service worker** (`sv-shell-v2`): a visit to `/` is never stored as the shell. Without a network `/` falls back to the shell, which goes to the remembered church.
- **Buttons**: "join a service" → the form, which reads a church's address word, a whole link or the church's name (`src/lib/church-address.ts`), asks `/api/churches/<address>` and goes to `/<address>`; without the script the form sends `/?church=…` and the server redirects. Team → `/team`. "Bring it to your church": the old button led to `/admin`, which this app does not have, and a church cannot sign itself up (accounts come from the first run or an invitation). So the card shows a contact line and a "write to us" button when `CONTACT_EMAIL` is set, and the team sign-in when it is not. **It is not set anywhere yet.**
- **Social preview**: title, description, `og:` and `twitter:` tags in the page's language, `hreflang` links for the four and `x-default`, one image without words, `client/public/social/preview.jpg` (1200x630).
- Checked: `npm run check`; headless Chromium on the built app, four languages at 320, 390, 430, 768, 960, 1280 and 1440 px (no sideways scroll, nothing clipped); what `/` and `/<church>` download; language by browser, by switch and remembered; the join form with a wrong address, a pasted link and no script; the installed app both ways; the service worker with and without a network; reduced motion (nothing moves, nothing hidden); a focus ring on every keyboard stop.
- Not verified: a real phone; Safari; a real social network's preview; the Android app itself at `/` (its header was sent by hand, and whether a given Android version still sends it is not known; the page's first script covers the other case).

## 14. The operator's microphone survives a tab change (#55)

Reported on production: during a service, opening Settings (or Team, or
Glossary) stopped the translation for every listener. The tabs were plain
links, so each loaded a new page, and the microphone lived inside the Live
screen (`Operator.tsx`), which was disposed with it.

- **Tabs inside the page** (`client/src/team/nav.ts`): a click on a link to
  one of the four tabs is caught once for the whole app and becomes
  `history.pushState`; back and forward fire `popstate` and the app follows.
  Each tab keeps its address (`/team`, `/team/members`, `/team/glossary`,
  `/team/settings`, with any `#place`), so a reload or a shared link opens
  the right tab. Left to the browser: the QR sheet, line-out links, other
  sites, links to a place on the same page, clicks with a modifier key or
  the middle button. After a move the page goes to the `#place` or the top
  and focus moves to the page; the window title names the tab.
- **One live session** (`live-session.ts`, wired in `session-browser.ts`):
  made when the person signs in on a working page, ended when they sign out.
  It holds the microphone, its sending to the room, the realtime
  connection, the screen-awake lock and the leave question. The microphone
  is sent exactly while the service runs, whatever tab is open. The Live
  screen and the slim bar only show it. The app bar is drawn once by
  `TeamApp`.
- **One sending tab per browser**: a Web Lock
  (`sanctuary-voice-operator-mic`) decides which tab sends; the operator's
  room identity is their account, so two sending tabs would push each other
  out of the room. A second tab waits and takes over when the first closes.
  The QR sheet and the emailed-link pages never take the microphone.
- **Slim bar** (`LiveStrip.tsx`) on Team, Glossary and Settings while the
  service runs: "Live · N minutes", what this device's microphone is doing
  (sending with its level, reconnecting, or not sent from here), and "Back
  to Live". Stopping stays on Live.
- **Leaving**: while the service runs the page asks the browser's leave
  question (`beforeunload`, added only while it runs, so the page can still
  use the back/forward cache otherwise). The browser shows its own wording,
  and only after the person has interacted with the page. Signing out during
  a service asks in the app first; if this device sends the microphone it
  says the translation will stop for everyone.
- **LiveKit page leave**: `disconnectOnPageLeave` is off in `mic.ts`.
  LiveKit disconnects on `beforeunload`, which also fires when the operator
  chooses to stay, and that cut the translation. The room is left on
  `pagehide` instead and joined again if the page comes back from the
  back/forward cache.

Other ways the microphone can stop during a service, checked:
- **Screen locking**: the screen-awake lock is held for the whole service on
  every tab and taken again when the page is visible again. If the person
  locks a phone by hand, or the system refuses the lock (battery saver),
  what happens depends on the browser: Android Chrome normally keeps
  capturing; Safari on iPhone interrupts capture in the background. A web
  page cannot prevent either. Use a laptop or a phone kept unlocked on power.
- **Browser in the background**: a suspended audio context is woken when
  the page is visible again (while it is suspended the raw microphone is
  sent, as before). LiveKit always disconnects when the browser freezes a
  page (`freeze`; it cannot be turned off); Chrome does not normally freeze a
  page that uses the microphone, and if it does, the microphone rejoins by
  itself with backoff when the page resumes.
- **Bluetooth or USB microphone changing**: unchanged and already handled:
  an input that ends is captured again (the remembered one, else the
  default) and sent again; when the remembered one is plugged back in it is
  used again. Not tried with real devices.
- **Still open**: if the team sign-in expires during a long service, a
  reconnect after a break is refused and not retried; the operator's own
  listening (the "Ascultă traducerea" card) stops when they leave the Live
  tab, which does not affect listeners.
- Checked: `npm run check` (12 new tests in `nav.test.ts` and
  `live-session.test.ts`); headless Chromium with a fake microphone against
  a local LiveKit server (see PROGRESS.md). Not verified: a real room,
  Safari, iPhone, real device changes.

## 15. Song lyrics held back by a stalled translation (#56)

Reported on production: after the worship app reconnected, the speech
stopped for a song (the song pause works) but listeners never got the
translated lyrics.

- The song pause starts as soon as `song.current` arrives; the lyrics are
  sent only once they are translated (`SongService.setCurrent`). Before,
  that waited for the section, its label, its title and the next label
  together, and the model's SDK sets no time limit, so one request that
  never answered held the section for good; the retries (after 1, 3 and
  8 s) only start after that wait. Requests in flight are shared by section
  and languages, so the stalled one was waited on again after the worship
  app reconnected.
- Now (`src/server/bridge/songs.ts`): each song translation counts as failed
  after 10 s (`translateDeadlineMs`) and the retries ask again one language
  at a time; the section goes out as soon as its text is ready, waiting at
  most 1.5 s for the label and title (otherwise they show as sung).
- `src/server/ai/text.ts`: every request passes the SDK's per-request
  `timeout_ms` (15 s; 60 s for interface strings). The SDK applies it to each
  of its up to five attempts.
- Things to look for in the logs when songs do not arrive: `song translation
  failed`, `song section not translated yet, trying again`, `song label
  translation failed`. Listeners whose language is the song's own language
  (the worship app's bridge source language, `ro` by default) get no lyrics
  by design.


## 16. Song translation: a spent daily limit, and fewer requests

Reported on production: the free tier of the Google key allows 500 text
requests a day for `gemini-3.5-flash-lite`. Song translation used them all; from
19:19 UTC every request got `429 … limit: 500 requests per day on Free Tier.
Please retry in 12h40m`, and listeners got the song pause with no lyrics.
Google's rate-limit page (read 2026-12-14): requests-per-day quotas reset at
midnight Pacific time, and limits apply per project, not per key.

- **A daily limit is told from a short one** (`src/server/ai/quota.ts`). A 429
  that names a per-day quota, or asks to retry after a minute or more, closes
  the gate for every text request (songs, labels, titles, signals, messages,
  interface strings) until the time Google gave, or the next Pacific midnight.
  Requests are refused without being sent while it is closed. A short 429 is
  retried after Google's delay or 1, 2, 4 s (at most 20 s, three times). The
  SDK's own retry on 429 is off (`retry_codes` 408, 409, 5XX): it sent five
  attempts for each 429, each one counted by Google. Help triage has its own
  client and is not behind the gate.
- **Counting**: every attempt is counted per Pacific day in `text_usage`;
  Settings → worship app card shows "Requests to Google today", when the limit
  starts again, or until when it is spent (`GET /api/team/usage`). The count
  is for the whole server.
- **What the operator sees**: while the worship app is connected and the limit
  is spent, the Live status bar says "Song lyrics are not translated: the
  Google key reached its daily limit, until about HH:MM" and leads to the
  Songs card, which says the same. The worship app reads it from
  `GET /api/bridge/status` → `songTranslation { available, quotaSpentUntil }`
  (ms), and `GET /api/team/bridge` carries `quotaSpentUntil` (ISO).
- **Listeners**: a section that has no translation is sent in the sung
  language with `translated: false`; the phone marks it "Not translated right
  now. Shown as sung." and the speech is not paused for it (a pause an earlier
  translated section had set ends after the usual 1.5 s).
- **One request per song** (`src/server/bridge/songs.ts`): the title, the
  section labels and every section, into every target language, in one
  structured request (`translateItems`, 45 s limit, counted as failed after
  50 s). Only the setlist is translated ahead: the current song, then the next
  one, then the rest in order.
- **Targets**: the languages of the listeners connected now, plus the
  language of the worship app's translation screen if it says one
  (`screen.language` { lang } on the socket; the worship app does not send it
  yet). The sung language is never a target. A listener in a language nobody
  heard yet gets the current section first (one small request), then the next
  section, then the rest of the setlist. A language nobody hears any more gets
  nothing new.
- **Kept on disk** (`song_translation`, migration 15): per church, keyed by a
  hash of the text, kind (title, label, section), source and target language,
  model and a hash of the glossary terms used (labels use none). A glossary
  change makes only the entries that used the changed terms unused; a model
  change makes all of them unused. Deleted with the church. The song's
  language is kept in `song_language`; until the worship app sends it, the
  church's speaker language is assumed. Privacy notes in `docs/PRIVACY.md`.
- **Requests for a setlist of 6 songs** (in tests, `songs.test.ts`): 6 for
  3 languages, 6 for one language, 0 when the same setlist is sung again (a
  reconnect, a restart, next week). Before: one request per section, per
  title and per distinct label, each for all event languages; with 5 sections
  a song that is about 41 requests, plus up to 4 SDK retries for each 429,
  and the same again after every restart (memory only).
- Checked: `npm run check` (524 tests; 15 new); the operator screen, the
  Songs card, Settings and a listener phone in headless Chromium in ro, en
  and nb with the limit closed by hand, screenshots looked at.
- **Not verified**: a real 429 from Google (the classification was written
  from the error text in the production log and Google's documented
  `RetryInfo`); the structured request against the real model with a real
  setlist; the worship app sending `screen.language`.


## 17. Songs: the mixer's sound, with the translation over it

What the owner asked: during a song the listener hears the room as it sounds at
the mixer, and the translation comes over it as a voice reading the translated
lyrics of the section on screen, with the music lowered while it speaks. The
lyrics come from the worship app's text only, never from listening to the
singing. Details of the mix: `docs/BRIDGE.md`, "The mixer's sound at songs".

- **Server** (`8f95148`): church setting `songOriginal` (migration 16
  `song_original`, off by default; `GET/PATCH /api/team/bridge`, also in the
  public church info). `SongService.onSongChange` → `context.syncSongOriginal`
  → `live.setSongOriginal(church, allowed && inSong)`. The worker
  (`transport-livekit.ts`) reads the active microphone a second time at 48 kHz
  and publishes it as `song_original` (Opus 64 kbit/s, no DTX, 100 ms queue);
  the engine keeps its own 16 kHz reader. A failed open is a warning to the
  operator and is tried again at the next section; lyrics and voice go on.
  Stopping the service, standby and rejoin are handled.
- **The operator's microphone** (`b6e70b8`): after joining, the operator's
  browser allows only the identity `worker` to subscribe to its tracks. Before,
  any participant with a listener token could have subscribed to `mic`.
- **Phone** (`65221bd`): the track is subscribed only while the server sends
  it and the person has "Music from the room at songs" on (default on); it plays
  through a gain in the song voice's AudioContext. Ducking to 25 %, fades,
  balance, read once per section, "Read again" on the card.
- **Line-out** (`75e9c7e`): the same mix; the balance is a setting on the page,
  kept on the device; the status says when a song is going out.
- **Team** (`c74b4bc`): the setting with the licence line (CCLI); the Songs card
  on the Live tab says "The mixer's sound is going to listeners".
- **Cost**: no extra participant minutes; about 0.03 GB per listener-hour of
  songs, inside Ship's 250 GB for any realistic month (`docs/COSTS.md`).

**What's new, for the team** (there is no "what's new" screen in the app; this
line is for the team's channel):

> RO: La cântări, ascultătorii pot auzi acum sunetul de la mixer, iar peste el o
> voce citește versurile traduse (muzica scade cât citește vocea). Se pornește
> din Setări → Aplicația de cântări, „Trimite ascultătorilor sunetul de la
> mixer în timpul cântărilor”. Verificați licența de streaming (de ex. CCLI).
>
> EN: At songs, listeners can now hear the mixer's sound with a voice reading
> the translated lyrics over it (the music dips while the voice reads). Turn it
> on in Settings → Worship app, "Send the mixer's sound to listeners during
> songs". Check your streaming licence (e.g. CCLI) first.

Verified: tests (536; 12 new: the original only during a song and out within a
second, retried after a failed open, the ramps' timing, a section not read
twice, off by default); a headless pass with real WebRTC against a local
LiveKit server (v1.13.11, dev mode), the real worker, an operator browser with
a fake microphone playing a music file, a listener phone, a line-out page and
a "spy" client with a listener token. **Not verified**: LiveKit Cloud; a real
phone (iOS Safari's Web Audio with a remote WebRTC track, Bluetooth latency);
the sound of a real mixer; the real voice model.


## 18. The team app on app.sanctuaryvoice.com

What the owner asked: the team is no longer at `sanctuaryvoice.com/team` but at
the root of `https://app.sanctuaryvoice.com` (already attached to the production
service). `sanctuaryvoice.com` keeps the front page, the church pages, the
line-out pages and the worship app's bridge.

**To switch it on: set `TEAM_ORIGIN=https://app.sanctuaryvoice.com` on the
production service in Render** (nothing else changes; `PUBLIC_BASE_URL` and
`RP_ID` stay). Until then the app behaves exactly as before, at `/team`.

- **Setting** (`967dcf6`): `TEAM_ORIGIN`, optional; `config.teamOrigin` (origin
  only) and `config.teamUrl` (the team origin, or `<PUBLIC_BASE_URL>/team`).
  Invitation, reset and add-church links are built from `teamUrl`. The same
  host as `PUBLIC_BASE_URL` is refused at start.
- **Passkeys** (`8928400`): expected origins are `PUBLIC_BASE_URL` and
  `TEAM_ORIGIN`; `RP_ID` stays `sanctuaryvoice.com`, so existing passkeys work
  on the subdomain, and the main site stays allowed during the move. A refused
  answer is now a 401 instead of a 500.
- **Server** (`60dc279`, `src/server/routes/team-host.ts`): on the team host the
  pages `/`, `/members`, `/glossary`, `/settings`, `/qr`, `/invite`, `/reset`
  are the shell with `<meta name="sv-team-root">`; `/manifest.webmanifest` is
  the team's own (name "Sanctuary Voice Team", navy-on-gold icon, `id`,
  `start_url` and `scope` `/`); `/api`, `/socket.io`, `/health`, files: as
  before; `/team…` drops its prefix (301); anything else goes to the same
  address on the main site (301). On the main site `/team` and `/team/…` go
  to the same page on the team host, path and query kept (301). The front
  page's team links name the team host.
- **Client** (`a004e8c`): `client/src/team/base.ts` (mounted at `/team` or at
  the root, by the server's mark); every team link goes through `teamHref`. The
  service worker keeps only a page its own host answered (no redirect), cache
  `sv-shell-v3`.
- **CI** (`a7c9bc9`): the check runs on pull requests to `main` too.

**Cookies.** The session cookie was already host-only (no `Domain`), so on the
team host it belongs to `app.sanctuaryvoice.com` alone; listeners' data on the
main site is not shared with it. Everyone on the team signs in once more on the
new host (a passkey is one tap).

**The installed team app.** One installed from `sanctuaryvoice.com/team` keeps
its old manifest (`start_url /team`), so it opens, is moved to the new host and
shows the team app, but as a page outside its scope (with an address bar on
some phones). Installing again from `app.sanctuaryvoice.com` gives the team's
own icon and name. The Android app (which loads the main site) is not changed:
a team link opened inside it leaves the app's site.

Verified: `npm run check` (560 tests; 24 new). A headless Chromium pass against
the production build with both hosts on this machine
(`sanctuaryvoice.localhost` and `app.sanctuaryvoice.localhost`, a virtual
passkey authenticator, the real verifier): an old
`sanctuaryvoice.localhost/team/invite?token=…` link landed on
`app…/invite?token=…`; joined, added a passkey; Live, Team, Glossary, Settings
and back to Live moved inside the page with the right address each time; reload
on `/settings` and back/forward worked; the QR page opened at `/qr`; the
manifest and the service worker were the team host's; `app…/betania` landed on
`sanctuaryvoice.localhost/betania`; signed out and signed in again with the
passkey; the only cookie was host-only on the team host; no page error and no
5xx. **Not verified**: the real domains on Render (DNS, certificate, Render's
`Host` header), real phones, an installed PWA moving across, a real email.

## 19. Sign-in with the church account (cont.sanctuaryvoice.com)

What the owner asked: the team signs in with the church's one account at the
account service (OpenID Connect, repo `sanctuary-account`, its
`docs/INTEGRATION.md`), off by default, today's sign-in kept behind
`LOCAL_SIGNIN` during the move, listeners untouched. Owner steps: `DEPLOY.md`,
"Sign-in with the church account".

- **Settings** (`src/server/config.ts`): `ACCOUNT_ISSUER`, `ACCOUNT_CLIENT_ID`,
  `ACCOUNT_CLIENT_SECRET` (all or none; `config.account`), `LOCAL_SIGNIN`
  (default on; `config.localSignIn`, always true while `account` is null so
  nobody can be locked out by it).
- **Database** (migration 17 `account_sign_in`): `account.account_sub` (unique
  when set); on `session`: `account_sub`, `account_sid`, `id_token`,
  `refresh_token`, `refreshed_at`. Only account-service sessions fill them.
  The ID and refresh tokens are stored as they are (the server needs them back
  for sign-out and refresh); the session token itself stays hashed.
- **Protocol** (`src/server/auth/account-sso.ts`): `openid-client` 6 does
  discovery, the code flow with PKCE (S256), `state`, `nonce`, the code
  exchange and its ID-token checks, refresh and the end-session address;
  `jose` verifies the back-channel logout token against the provider's JWKS
  (RS256, `iss`, `aud`, the logout event, no `nonce`). Discovery is read again
  before every sign-in, so a provider that went down after start is reported
  on the team page instead of the browser's error page. Plain `http` issuers
  only outside production.
- **Routes** (`src/server/routes/account-sign-in.ts`, only when configured; on
  the team host, `/auth/` is served there like `/api/`): `GET /auth/login?next=`
  (moves to the team host if opened elsewhere), `GET /auth/callback`,
  `GET /auth/switch` (ends the account session so another account can sign in),
  `POST /auth/backchannel-logout`. `POST /api/auth/sign-out` answers
  `endSessionUrl` for an account session and the client goes there
  (RP-initiated logout, back to `TEAM_ORIGIN`). Every refusal returns to the
  sign-in page with `?account=<reason>`: `unreachable`, `expired`, `cancelled`,
  `failed`, `no_app`, `unknown`, `disabled`, `no_church`.
- **Who comes in** (`src/server/auth/account-members.ts`): no `apps.voice` →
  `no_app`; the member linked to `sub`; else the member with that email when
  `email_verified` and not linked yet (linked now, role kept); else `unknown`
  (since section 20 a person nobody matches is made instead; see there);
  disabled → `disabled`; the member's church slug not in `apps.voice` →
  `no_church`. Name and email follow the account service (the email only when
  no other member has it).
- **Refresh** (`src/server/auth/account-refresh.ts`): every 5 minutes, each
  account session whose access is older than 45 minutes is refreshed with its
  rotating refresh token, server side. Refused (`invalid_grant`: signed out
  there, disabled), church no longer listed, or member disabled here → that
  session ends. Provider unreachable → nothing changes, tried next round. The
  browser, the live channel and the microphone are never involved.
- **Local sign-in off**: `LOCAL_SIGNIN=false` makes password sign-in, passkey
  sign-in and both reset routes answer 403 `local_signin_off`. Invitations
  still work (the person then signs in with the account); first run still
  works on an empty installation.
- **Client** (`client/src/team/Access.tsx`): "Intră cu contul bisericii" first,
  then "sau ca până acum" with passkey / password while local sign-in is on;
  the notices and the "no access" card ("Intră cu alt cont", "Înapoi la
  intrare"); strings in ro / en / nb (`signin.account*`, `account.*`,
  `noaccess.*`). The Vite dev server proxies `/auth`.
- **Export** (`npm run export-accounts`, `src/server/cli/export-accounts.ts`):
  the account service's import format, one row per active member.

Verified: `npm run check` (13 new tests, `ACCOUNT-SIGNIN-01`…`13`, against a
real `oidc-provider` set up like the account service, both servers listening:
settings unset, first match by email, refused unknown email, church not listed
/ app not given / disabled, provider down then back, local sign-in off, refresh
during a running service with the operator's live connection open, provider
down during a refresh, refused refresh, RP-initiated logout, back-channel logout
ending one device only, a bad logout token, team host routing, the export).
A headless Chromium pass against a local build of `sanctuary-account` (its
own admin pages and CLI): the owner set a password from the owner link, added
the app `voice` in Administration → Apps (secret shown once), the export of
this app's team was imported with its CLI; then on the team page: single
sign-on without a question, sign-out ending the account session too, sign-in
again with the account password, sign-out in the account launcher ending the
team session (back-channel), the no-access card, and with the account service
stopped the notice plus the old password sign-in. **Not verified**: the real
`cont.sanctuaryvoice.com` and `app.sanctuaryvoice.com` on Render (https,
reachability of the back-channel address from the account service), real
phones, the installed team app going through the account service.

## 20. A new person is added on their first church-account sign-in (ACCOUNT-AUTOCREATE)

What the owner asked: people are added only at cont.sanctuaryvoice.com. A person
the account service gave Sanctuary Voice in a church this app knows, whom no
team member matches, is no longer refused: the member is made.

- **Who** (`src/server/auth/account-members.ts`): no `apps.voice` → `no_app`;
  linked by `sub` → that member; no verified email → `no_email` (nobody found,
  linked or made); a member with that email: linked once if not yet linked
  (role kept), refused `unknown` if already linked to another person; nobody
  with that email → made in the **first church key of the token that is a
  church slug here**, as **Guest** (Oaspete, since ROLE-GUEST, section 21; it
  was Operator in PR 61; never Owner), no
  password, name and email from the token, linked by `account_sub`, log line
  `account sign-in: new team member made from the church account` (church slug
  and role, no personal data). No church in the token → `no_church`; only
  church keys this app does not know → `unknown_church`.
- **Never**: a role is changed at sign-in or refresh; owner rights are given.
- **Database** (migration 18 `account_autocreate`): `account.joined_via_account_at`
  and `account.newcomer_seen_at`.
- **The owners' notice**: `GET /api/team/newcomers` (owners) lists the new
  people not yet seen; `POST /api/team/newcomers/seen` (owners, optional `ids`)
  dismisses them; setting a member's role also dismisses them. `GET
  /api/team/members` carries `newcomer`, `joinedViaAccount` and
  `churchAccount`. The Live tab (before the service, owners only) shows "Noi
  în echipă, prin contul bisericii: …" with "Deschide Echipa"; the Echipă page
  shows the card "Oameni noi au intrat cu contul bisericii" with "Setează
  rolul" per person (opens that member's actions) and "Am văzut", and a "nou"
  tag in the list. "contul bisericii" appears among a member's ways in. No
  email is sent.
- **Texts**: `noaccess.no_email`, `noaccess.unknown_church`, a new
  `noaccess.unknown` (email already linked to another account), `newcomers.*`,
  `team.newTag`, `team.churchAccount` in ro / en / nb. Sanctuary Voice has no
  "Ce e nou" screen (that is the worship app's).

Verified: `npm run check`; tests `ACCOUNT-AUTOCREATE-01…03` and the changed
`ACCOUNT-SIGNIN-04` against the real `oidc-provider` (made as Guest, linked,
newcomer, refused owner pages, found by `sub` next time, notice listed /
dismissed by role / "seen", existing owner and operator unchanged after two
rounds by email and by sub, refusals for no email / no church / unknown church
/ email of another person). Notice and Echipă card looked at in headless
Chromium at 390 px. **Not verified**: the real account service on Render.

## 21. The Guest role: look, do not change (ROLE-GUEST)

What the owner asked: a role below every other, "Guest" (ro "Oaspete", nb
"Gjest"). People made at their first church-account sign-in (section 20) get
it. Existing members keep their roles.

- **Database** (migration 19 `role_guest`): `account.role` CHECK now allows
  `owner`, `operator`, `guest`. SQLite cannot change a CHECK, so the table is
  rebuilt; the migration runner gained `rebuildsTables` (foreign keys off
  around that migration, `foreign_key_check` after, back on), otherwise
  `DROP TABLE account` would cascade to sessions and passkeys. Invitations
  still give only owner or operator.
- **Server** (`src/server/auth/guard.ts`): `requireTeam` = signed in and not a
  guest, else `403 {code: "guest"}` with "You are a guest: you can look, not
  change anything. Ask a church admin for a role." Every team action route
  (live start/stop/fix/languages, operator signals, messages, listeners,
  settings, glossary changes, worship pairing, line-out, team) uses it; owner
  routes still use `requireOwner` (a guest gets `forbidden`). The operator
  websocket closes for a guest (1008), so no microphone and no live channel.
- **A guest may**: `GET /api/live/state` (now also `listeners`, the count),
  `/api/team/languages`, `/api/team/qr`, the glossary and its live
  instruction, their own sign-in pages (passkeys, password), sign out.
- **Client**: a guest gets no live session; every tab except Glosar shows
  `GuestHome` (`client/src/team/Guest.tsx`): church, "Oaspete", the guest
  line, the service state (running / stopped, listeners, languages, read again
  every 10 s), "Ascultă ca un participant" (the listener page) and the
  participants' link / QR. Glosar is read only (no add / edit / delete). The
  app bar shows only Live and Glosar.
- **Owners**: guests are first in the Echipă list, with a one-click "Fă-l
  operator"; under Administrează: guest → operator / owner, operator → owner /
  guest. The ACCOUNT-AUTOCREATE notice says they were added as Guest and its
  "Setează rolul" opens that row.
- **Texts** (ro / en / nb): `role.guest`, `guest.line`, `guest.stateTitle`,
  `guest.languages`, `guest.listen`, `team.makeGuest`, `team.roleGiven`, new
  `newcomers.text`.

Verified: `npm run check`; tests `ROLE-GUEST-01…05` (about 47 forbidden calls
refused, allowed views, websocket refused, owner promotes and the same session
can then start, migration 18→19 keeps accounts, sessions and passkeys) and
`ACCOUNT-AUTOCREATE-01` (made as guest). Headless Chromium at 390 px and
1366 px as a guest and as the owner (promotion by one click). **Not
verified**: Render, real phones, the real account service.

## 22. Roles from the church account (ROLES-SIMPLE)

**Since TEAM-ROLES (2027-01-02):** the owner sets one role per person in a church
at cont.sanctuaryvoice.com, for every app: Owner, Leader, Operator or Member, with
ticks (account repo PR 14, claim `church_roles` = church key → `{ role, duties }`,
scope `roles`). Here (`rolesFromClaims` in `src/server/auth/account-sso.ts`):

| Account | Here (shown) | Internally |
| --- | --- | --- |
| Owner | Owner | `owner` |
| Leader / Operator with the tick `translation` | Operator | `operator` |
| anyone else | Member (looks, section 21) | `guest` |

Where no such role is set yet, the older role of the app's access counts (claim
`app_roles`, account repo PR 7): guest → Member, member → Operator, admin → Owner,
so nothing changes for a person until their role is set. "Guest" / "Oaspete" is
shown nowhere any more. Tests `TEAM-ROLES-01`, `-02`. The rules below hold for both.

- **Off until `ROLES_FROM_ACCOUNT=true`** (and only with the account sign-in
  configured). Off: the app asks the same scopes as before and never changes a
  role (tests `ROLES-SIMPLE-02`).
- On: the sign-in asks for `openid profile email access roles`; the role is
  applied in `memberFor` (every account sign-in, new people included) and in
  `AccountRefresher.round` (every background refresh). The role is read from the
  database at each request, so nobody is signed out.
- **Live service**: while the church's service runs, a role is never lowered;
  it waits for the next sign-in or refresh after the service stops. A higher
  role applies at once.
- **Never without an owner**: when the account would take the role from the
  church's last active owner, they keep it; `account.role_kept_wanted` /
  `role_kept_at` (migration 20) note it, a warning is logged ("would leave the
  church without an owner") and owners see "Biserica ar rămâne fără
  Owner" on Echipă and on the live page (`/api/team/newcomers` →
  `roleKept`). It clears when the role can be applied.
- **No role for this church in the token**: the role stays (logged).
- **Echipă**: for church-account members (`account_sub` set) the role is shown
  with "(setat în contul bisericii)" and the link "Schimbă în contul bisericii"
  (the account issuer); no role buttons, no one-click "Fă-l operator"; PATCH of
  their role answers `409 role_from_account`. Stopping access, signing out and
  the rest stay here. People who sign in the old way (not linked, LOCAL_SIGNIN)
  keep a local role that the owner sets here as today.
- Sessions started before the setting was turned on carry refresh tokens
  without `roles`: their role changes at their next account sign-in.

Verified: `npm run check`; tests `ROLES-SIMPLE-01…08` against a real
`oidc-provider` (mapping at sign-in and refresh, off = today, last owner kept,
live service, Members read-only, old sign-in keeps the role);
`node scripts/browser-roles.ts` (Vite + test provider, headless Chromium at 360
and 1280 px). **Not verified**: Render, the real account service, real phones.

## 23. Demo churches with an end date (DEMO-CHURCH)

The platform owner makes demo churches at cont.sanctuaryvoice.com (a "Demo" tick
box with an end date and, optionally, live translation minutes per day). The
account service sends them in the claim `church_info` (scope `access`):
`{ "<church key>": { "name", "demo_until", "live_minutes_per_day" } }` for exactly
the church keys in `apps` (sanctuary-account `docs/INTEGRATION.md` section 4a).

- **Made at the first sign-in** (`auth/account-members.ts`): when none of the
  token's churches is known here but `church_info` describes one, that church is
  made with slug = key and the claim's name, then the person joins it as every
  newcomer does (Guest; with `ROLES_FROM_ACCOUNT=true` the role follows
  `app_roles`, so the demo's first admin becomes Owner). **Without
  ROLES_FROM_ACCOUNT the first person stays Guest and the church has no owner
  here.** A reserved or invalid slug refuses the sign-in (`?account=church_refused`,
  "Biserica din contul tău nu poate fi creată aici …"). The other refusals stay.
- **Stored and refreshed**: table `church_demo` (migration 21; a church without a
  row is a normal church) holds `demo_until` and `live_minutes_per_day`, set from
  the claim at every account sign-in and background refresh. A token without the
  claim changes nothing.
- **How live minutes are counted** (`live/demo-minutes.ts`): the time the church's
  live service runs, Start to Stop, whatever the number of languages or
  listeners, per church and Norwegian day (Europe/Oslo), in table `live_usage`.
  While running it is written every 15 s (and at Stop), in whole seconds; a run
  across midnight is split between the two days. At the limit the service is
  stopped like the operator's Stop and everyone connected gets `demo-stop`;
  Start answers `409 demo_limit` until the next Norwegian day. After the demo's
  last day Start answers `403 demo_ended`, `/listen` too, and a service still
  running at midnight is stopped.
- **Screens**: every team page shows "Demo până la <data>" and, with a limit,
  "Traducere live azi: N din M min" (read every 30 s) or "Limita zilnică de
  traducere a demo-ului a fost atinsă (M min)." The listener page `/<slug>` of an
  ended demo says "Demo-ul acestei biserici s-a încheiat …"; after the daily limit
  the waiting screen says "Traducerea s-a încheiat pentru azi." (two new listener
  strings in all 26 built-in languages; churches' generated languages show them in
  English until regenerated).
- Browser pass: `node scripts/browser-demo.ts [out]`.


## 24. The live translation from the worship app's operator console (WORSHIP-TRANSLATE-PANEL)

An Owner or Operator of a church runs the live translation from the worship app's operator
console (`/events/:id/operator` there), in the same tab, without opening this app.

- **Who sees it** (`src/server/routes/worship-panel.ts`): each time the console loads, the worship
  app's server calls `POST /api/bridge/operator-panel` with the church's **pairing token** and
  `{ sub, churchKey, origin }`. Allowed only when the pairing's church has the address
  `churchKey` and the team member of that church linked to `sub` (church-account sign-in) is an
  owner or operator and not disabled. Otherwise `{ allowed: false, reason: other_church |
  not_member | role }` and the console shows nothing. 401 `unpaired` without a live pairing.
- **The panel** is the page `/team/worship-panel?c=<code>` (`/worship-panel` on `TEAM_ORIGIN`),
  `client/src/team/WorshipPanel.tsx`, framed by the worship app. The code (one-time, 2 min, hash in
  memory, `src/server/bridge/panel-grants.ts`) is traded at `POST /api/team/worship-panel/session`
  for an ordinary team session cookie of that person (the role is read again then). The worship
  app and this app are the same site (`*.sanctuaryvoice.com`), so the cookie works in the frame.
  Only that page, and only with a live code, gets `frame-ancestors 'self' <the worship origin>`;
  every other page keeps `'self'`. The service worker never keeps that page.
- **No second engine**: the panel is the team app's own `createLiveSession` (realtime channel,
  state, roster, languages, Web Lock for the sending tab, screen wake lock) and `OperatorMic`
  (device, level, sending to the church's room, reconnecting by itself), with the browser's leave
  question off (`askBeforeLeaving: false`): the worship page asks "Oprești și traducerea?" itself.
  Start / Stop / state are the same as on every Live screen of the church; one Stop stops it for all.
- **postMessage** (`client/src/team/worship-panel-link.ts`): the panel posts `state` (running,
  mic, reconnecting, height) to the worship origin only; it accepts only `{ source: 'worship',
  type: 'stop', id }` from its parent window at that origin and answers `stopped`.
- **Strings**: `panel.*`, `error.panel_code`, `error.panel_role` (ro / en / nb); the panel follows
  the worship app's language (`lang`) and theme (`theme`) and does not change the team's saved language.
- **Browser pass**: `LIVEKIT_SERVER=<livekit-server binary> node scripts/browser-worship-panel.ts
  [out]` (needs `../worship-app` with its dependencies, Chromium, ports 7880, 8080, 5173 free).
- **Not verified**: the real domains on Render (the frame, the cookie in the frame on Safari),
  LiveKit Cloud, a real microphone, real phones.

## 25. Live status card and the live event log (LIVE-STATUS)

What is happening in the live translation, for Owner and Operator, on the Live screen and inside
the worship app's translation panel; and the same events as lines in the server log.

- **The card** "Stare live" (`client/src/team/LiveStatusCard.tsx`, rules in `live-status.ts`):
  first in the Live screen's column; in the worship panel (`WorshipPanel.tsx`) the same component,
  unframed, while the service runs. One line per part, each green / amber / red / grey with a mark
  (✓ ! ✕ ·) and words: microphone (device, level, sending, muted by the system, sent from another
  tab), connection to LiveKit (livekit-client `ConnectionQuality`; round trip, packet loss and
  upload bitrate from `getSenderStats()` every 2 s; reconnects this page), one line per stream
  (language or language/voice: starting / running / reconnecting / stopped / error, the reason in
  words, delay speech → translation, seconds since the last translated audio; amber after 60 s
  without output while people listen), listeners (total, per language, poor connection from the
  phones' existing `health.weak`), songs (song on screen: translation ready / from the cache /
  being translated / held back by the quota; SONG-ORIGINAL on/off), a demo's minutes today.
  "Detalii" shows the figures and the last 30 events newest first; "Copiază" copies them with a
  heading line. Strings `ls.*` (ro / en / nb).
- **Server**: `GET /api/live/status` (`routes/live-status.ts`, `requireTeam`: Guest 403 `guest`)
  gives the streams (`LiveService.diagnostics()`), the last 30 events, the song and the demo; the
  card reads it every 3 s while visible. `POST /api/live/events` takes only the page's own
  `op_reconnecting`, `op_reconnected`, `op_lost`, `op_quality` (30 a minute).
- **Event log** (`src/server/live/event-log.ts`): one raw line per event,
  `live_event church=<slug> lang=<x> kind=<kind> code=<code> detail=<detail>` (missing = `-`,
  a value with a space, quote or `=` in JSON double quotes), and a row in `live_event`
  (migration 22), the last 500 per church, deleted after 7 days (hourly sweep and never shown
  older). Details are cut to 160 characters and anything like a key, token, `key=` parameter or
  JWT is replaced before it is written. No audio, no transcript text.
- **Kinds**: `service_start`, `service_stop` (code `team` / `demo` / `shutdown`), `mic_joined`,
  `mic_left`, `livekit_reconnecting|reconnected|lost|rejoined` (the server's worker),
  `op_*` (the operator's browser), `lang_start`, `lang_stop`, `engine_open`, `engine_drop`
  (code = close code, or `quota` / `invalid_key` / … when the reason says so), `engine_reconnect`
  (code of the drop, ms it took), `engine_error`, `engine_failing`, `engine_start_failed`,
  `engine_restart`, `jump_live`, `stream_capped`, `song_translated`, `song_cached`,
  `song_failed`, `song_quota`, `demo_limit`, `demo_ended`. `quota_spent` is reserved (the quota
  gate shows per church as `song_quota`).
- **Reading Render logs**: search `live_event church=<slug>`; e.g. `kind=engine_drop` for Google
  closing sessions.
- **Browser pass**: `LIVEKIT_SERVER=<binary> node scripts/browser-live-status.ts [out]` (Owner and
  Operator at 390 and 1280 px, Guest); the worship panel pass checks the card in the frame.
- **Not verified**: real Gemini errors (codes and wording come from the SDK's close reasons as
  seen in tests), LiveKit Cloud quality figures, Safari's `getSenderStats`, real phones.

## LIVE-ERROR-REASON (2026-12-28)

- A refusal while a Gemini session was still opening ("Live connection closed before setup
  completed (code N): …", the SDK's wording) lost its close code, and most reasons were shown as
  "eroare necunoscută". The close code is now read from that text too.
- New codes in `engineErrorCode`: `credits` (prepaid Gemini credit spent), `model` (model not
  found), `unavailable`, `livekit` (the translated track could not be published).
- When the code alone does not explain the failure (`unknown` or a bare close code), the card and
  the timeline show the original message after it.
- **Checked for real**: only the refusal of an invalid key (1007). The other wordings come from
  Google's documentation and public reports.

## PWA-INSTALL (2026-12-28)

The listener page goes on the phone's home screen, so nobody scans the code twice.

- **The church's address carries its own manifest from the first byte** (`src/server/routes/church-shell.ts`):
  `/<slug>` is the app's shell with that church's manifest, title and `apple-mobile-web-app-title`.
  An iPhone home-screen app has its own storage, apart from Safari's, so `start_url` (`/<slug>`) is
  what brings it to the right church. The language is chosen once more inside it, then kept.
- **The card** (`InstallCard.tsx`, rules in `src/lib/install.ts`) on the choose, waiting and listening
  screens (not on the reading screen): Android opens the browser's own question
  (`beforeinstallprompt`, kept from the first script); iPhone / iPad shows three steps. Not shown in the
  installed app, on computers, or inside other apps' browsers on iPhone. "Nu acum" holds 30 days.
- **Screen on**: home-screen apps before iOS 18.4 ignore the wake lock, so the silent video runs too.
- Strings `install.*` in the 26 built-in languages. A language generated earlier for a church shows
  them in English until its strings are generated again.
- **Browser pass**: `npm run build:client && node scripts/browser-install.ts [out]`.
- **Not verified**: a real install on a real iPhone or Android; sound in the installed iPhone app; the
  exact menu words of iOS in every language (they are from memory; the steps also show the signs).

## GEMINI-SAVE (2026-12-28)

Google was paid twice for a language with two voices, and for silence; and the credit ran out
in the middle of a service.

- **One session per language.** The team picks each language's voice on the Live screen
  (`PUT /api/live/voice`, column `church_language.voice`, migration 23; null = the speaker's own
  voice, the default). This reverses PR 22. Track names are `tr_<lang>`. A phone with an older page
  that asks for a voice gets the language's stream (`src/lib/voices.ts`).
- **Silence is not sent** (`SendGate`, `silence.ts`); how eagerly is set per church, see SILENCE-GENTLE
  below. It uses the silence filter's threshold (`LIVE_SILENCE_THRESHOLD_DB`), also
  when that filter is off. The pause at songs keeps its own `PAUSE_FLUSH_MS`.
- **Closed after `CLOSE_AFTER_SILENCE_MS`** (5 min; songs do not count), opened by the next voice frame;
  up to `REOPEN_HOLD_MS` (20 s) of speech is kept until the engine is open. Snapshot
  `waitingForVoice`, stream state `waiting`, events `silence_close` / `silence_reopen`.
- **Usage** (`engine-usage.ts`, table `engine_usage`, migration 24): audio sent to a connected session,
  per church, Oslo day and language, written every 15 s. `GET /api/live/usage` (team), inside
  `GET /api/live/status`; the owner's price and monthly minutes go through `PATCH /api/team/settings`.
  The warning starts above 80 %. Counted from this version on; nothing is known about before.
- **Credit spent** (`src/engine-test/billing.ts`): a billing refusal is code `credits`; the first one sets
  `halted`: every retry is dropped (service and Gemini adapter) and only `POST /api/live/restart-engine`
  (team), or a new Start, asks Google again. The ordinary 429 "check your plan and billing details" is
  not one of these and is still retried. Event `credits_out`.
- **Browser pass**: `LIVEKIT_SERVER=<binary> node scripts/browser-gemini-save.ts [out]`.
- **Not verified**: anything against real Gemini: the speaker's-own-voice default in a real session, wordings of billing refusals other than "prepayment credits are
  depleted"; whether −50 dBFS suits each church's mixer (a speaker quieter than that is not translated).
- `listen.waitingSpeaker` and `listen.paused` are in the 26 built-in languages; a language generated
  earlier for a church shows them in English until its strings are generated again.

## SILENCE-GENTLE (2026-12-28)

Holding back silence after 3 s, and sending the kept second in one burst, made the translation choppy.

- **"Economie la liniște"** (Setări → Consum), per church: `church_settings.silence_mode`, migration 25,
  rules in `src/lib/silence-saving.ts`. `off`: always sent, never closed. `light` (default): held back after
  10 s of quiet, the last 3 s kept. `normal`: 5 s and 2 s. The 5-minute close is in `light` and `normal`.
  The owner changes it (`PATCH /api/team/settings`), a running service follows at once
  (`registry.setSilenceMode`); the operator sees it.
- **Paced resume** (`paced-outbox.ts`, one per language): the kept audio goes out at real time, the live
  audio waits behind it and goes out at `CATCH_UP_RATE` (1.25) until nothing waits. At exactly real time
  the translation would stay 3 s late until the next long silence. With 3 s kept it is live again after
  about 16 s. The same queue is used after the 5-minute close. Nothing is dropped or reordered, except by
  the operator's "Repară întârzierea", which starts afresh, and speech beyond 20 s if Google does not open.
- **Event** `silence_gate`, code `closed` / `open`, detail `quiet=<s>s buffer=<ms>ms`, no language (one
  gate for all). On closing, `buffer` is how much it will keep; on opening, how much is sent first.
- **Status card**: row "Economie la liniște" (`silence: { mode, open }` in `GET /api/live/status`).
- **Browser pass**: `LIVEKIT_SERVER=<binary> node scripts/browser-silence-gentle.ts [out]`.
- **Not verified**: how it sounds with real Gemini. The Gemini adapter's own reconnect still replays up to
  3 s (`MAX_PENDING_AUDIO_MS`) at once.

## LISTENER-FEEL (2026-12-29)

How the participant page moves and answers the finger, after the `apple-design` skill. The look
(navy, tiles, the amber button) is the owner's mockup and stays.

- **Sheets** (`client/src/listener/BottomSheet.tsx`, numbers in `src/lib/spring.ts`): "Opțiuni" and
  "Am o problemă" rise on a spring, are dragged by their header 1:1, are judged by where a flick is
  heading, and can be caught anywhere while moving. `onClosed` fires when the sheet has left. From
  40rem up it is a centred card, not dragged.
- **Team message and headphones question**: come from below and leave the same way; they are not dragged
  away, because they need an answer. The headphones question dims the screen behind.
- **Touch**: every control answers on the press. iPhone Safari shows `:active` only on a page with a touch
  listener, hence the empty one in `ListenerApp.tsx`. Hover colours only where there is hover.
- **Choose screen**: the tapped tile stays where it is and shows it is being fetched (`aria-busy`).
- **Battery**: the voice bars and the glow animate transform and opacity only, no layout while playing.
- **Letter spacing** goes through `--sv-tracking-tight`, so Arabic, CJK etc. keep theirs.
- **Browser pass**: `node scripts/browser-listener-feel.ts [out] [--pictures]`.
- **Not verified**: a real iPhone or Android (feel, `:active` in Safari, blur speed on an old phone).

## CHURCH-ICON (2026-12-30)

- A church can have its own icon on the home screen: `church.app_icon` names a drawn set
  (`src/lib/church-icon.ts`), used by the church's page (iPhone) and its manifest (Android). NULL is
  the usual mark. Only `bpms` ("BPMS" over "translate") exists.
- Migration 26 gives it to the owner's own church: address `maranata-stavanger`, or a name that begins
  "Maranata-Over" (what their phone shows). There is
  no switch for it in Setări.
- Another set: `node scripts/draw-church-icon.ts <set> <row 1> <row 2>`, add the name to
  `CHURCH_ICON_SETS`, set the column.
- An icon already on an iPhone does not change: remove it and add it again.

## PROGRAM and START-NOTICE (2026-12-30)

**The next program.** The worship app sends its coming events (`POST /api/bridge/programs`, pairing
token; name, date, time, moment, time zone) when its owner turns that on (Setări → Sanctuary Voice there;
off by default). Kept as JSON on the pairing (`bridge_pairing.programs`, migration 27), so unpairing ends
it. `GET /api/churches/:slug` gives the next three; the page picks the first by its own clock
(`src/lib/program.ts`), so it moves on without asking. A program stays "next" for an hour after its start.
Times are the church's, wherever the phone is. The name is shown as written, not translated.

**The waiting screen** says "No event has started yet" (`waiting.none`; "Starting soon" is gone, it was
shown days ahead too).

**The start notice** (`src/server/push/`): "Tell me when it starts" on the waiting screen.

- Web push with `node:crypto`, ported from the worship app. The server makes its key pair on first use and
  keeps it in the database (`push_key`, migration 28): no Render setting. Losing that row silences every
  phone until its page is opened again.
- Sent a minute after the live translation starts, if it still runs. Not again when the last announced
  event stopped less than 30 minutes ago (`push_notice`). A sound check longer than a minute is announced.
- A phone with the page open on its screen is left out. An address the push service calls gone is deleted.
- Only the browsers' own push hosts are accepted (`isPushEndpoint`): the address comes from the phone.
- iPhone: only in the app on the home screen (iOS 16.4+). In Safari and in the Android shell app nothing is offered.
- **Browser pass**: `node scripts/browser-next-program.ts [out]` (stand-in for the push service).
- **Not verified**: a notice through Apple's or Google's real service, on a real phone.
