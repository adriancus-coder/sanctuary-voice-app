# Sanctuary Voice — specification (permanent record)

This file is the authoritative, self-contained record of the instructions that
drive this app, so that no later session depends on a chat transcript.
It holds the original prompts **word for word**. Standing rules and per-stage
status live in `CLAUDE.md` and `docs/PROGRESS.md`; read all three at the start of
every stage, and re-read this file at the start of each stage.

**Branch roles (owner's decision, 2026-12-14).** The prompts below were written
while the app was built on the branch `next`, and they are kept word for word,
so they still say "work on `next`" and "never touch `main` / `dev`". Those
two instructions are superseded: `main` is production (sanctuaryvoice.com);
`dev` is the test branch (dev.sanctuaryvoice.com); work happens on `dev` and
reaches `main` only by a fast-forward from `dev`, never on a Sunday; the old
app is preserved on `archive/main-old-app-2026-12` and
`archive/dev-old-app-2026-12`; the branch `next` is retired. Wherever a prompt below tells a session to work on or push to `next`,
read `dev`. Nothing is taken from the old app: that part stands.

Scope note: this file holds the prompts word for word. **Prompt 0 — Project
genesis** below is the authoritative definition of the full Sanctuary Voice
rewrite (the eight app-build stages) and the **listener-interface-language
addition**; it was pasted by the user into the app-build session and is recorded
here verbatim from that session's own transcript — not read from the old app.
Prompts 1–3 are the earlier engine-test / drift prompts. **Prompt 4** is the
headphones addition and its correction. Read all three of this
file, `CLAUDE.md` and `docs/PROGRESS.md` at the start of every stage.

---

## Prompt 0 — Project genesis (the app build), verbatim

The full brief for the listen-first live-translation app, including the eight
`NEXT-` stages and the listener-interface-language addition. Recorded verbatim
(fenced to preserve every backtick and line break exactly):

```text
SANCTUARY VOICE — THE NEW APP ON `next` (listen-first live translation)

Repo: adriancus-coder/sanctuary-voice-app, branch `next` (engine test already there).
Never touch, read or copy from `main` / `dev`: this is a new app, nothing is taken from the
old one. Never commit secrets or recordings. Push to `next`; no pull request, no force-push.
One change per commit, subject starting with a CAPS marker prefixed NEXT-. `npm run check`
(typecheck, lint, tests) must pass before every commit.
Verify every external API against its CURRENT official documentation before coding. Where
something below is unsupported or different, do not guess and do not silently substitute:
use the closest supported option and state it in the report.
Work through all stages in order without waiting for me. If a stage is blocked (missing
key, account, device), finish everything in it that can be finished, mark the rest clearly,
and continue.

WHAT IT IS
A church runs it during a service. An operator presses Start; the speaker's voice is
translated speech-to-speech; people in the room listen in their own language on their own
phone with headphones. Text is optional. Songs arrive as text from the church's worship
app and are shown (and read) translated. It must be easy to use and easy to set up.

DECISIONS ALREADY MADE (do not reopen)
- Engine: Google Gemini 4 Live Translate (`gemini-4-live-translate`), one session per
  target language, source language auto-detected (Romanian or Norwegian, may switch).
  Keep the engine behind an interface so it can be replaced. Reuse the adapter, proxy
  handling and reconnect/resumption logic proven in src/engine-test.
- The engine test showed `echoTargetLanguage: false` does NOT silence a target equal to
  the spoken language. The app must do it: while the detected source equals a target,
  that target's audio is muted and its listeners see "the speaker is speaking your
  language" and the source text.
- Start a language's session only while it has a consumer (a listener, a line-out, or a
  worship translation screen). No consumers = no session = no cost.
- Audio to phones: WebRTC through LiveKit Cloud (LIVEKIT_URL, LIVEKIT_API_KEY,
  LIVEKIT_API_SECRET). The operator's microphone is published to the room; a server
  worker feeds it to the engine and publishes one translated audio track per language;
  a listener subscribes to exactly one. App state, text, diagnostics and commands use the
  app's own realtime channel, not LiveKit.
- Stack: TypeScript everywhere, current Node LTS, one web service on Render, SQLite on a
  persistent disk, web client built once and shipped as PWA and (stage 7) as an Android
  app with Capacitor. Choose current, well-supported libraries and say which and why.
- Multi-church from the first commit: every row and every room belongs to a church.
- Listeners never have accounts. Only the team does.
- No audio is stored. Translated text is not stored after the service ends. Listener
  diagnostics are kept 30 days. Nothing personal is sent to the AI provider except the
  speech and song text being translated.

SKILLS AND AGENTS (design and UI)
First list the skills and agents available in this session and write the list in the
report. Install into this branch (.claude/skills) the two skills the church's other app
uses, `frontend-design` and `impeccable`, copied with their notices from the public repo
adriancus-coder/worship-app (branch dev, .claude/skills). Use them, and any suitable
installed agent, for every screen, and say per screen which were used. Implement the
design below; do not invent another style.

DESIGN (authoritative; the canvas it comes from cannot be opened from here)
Tokens
- Listener and line-out screens are dark, because the screen stays on in the room:
  ground #15193A, raised #1F2550, track #2C3368, text #FFFFFF, muted text #A9AFD6,
  accent amber #F5B83D with #15193A text on it, switched-off #565C8A.
- Team screens are light: ground #F3F4F8, surface #FFFFFF, ink #15193A, muted #565C7A,
  borders #C5C9DC and #E3E6F0, ok #1F7A5C, problem #B3362B on tint #FBEDEB, warning
  #8A5A00, primary action amber #F5B83D with ink text.
- Type: Golos Text for interface (400–700); Literata for translated text that is read.
  Self-host both. Radii 16–20 on cards and buttons, 22 on pills. Touch targets ≥ 44 px.
  No emoji; inline stroke icons. WCAG AA contrast, visible focus, reduced motion honoured.
Screens (Romanian copy shown; see LANGUAGES)
1. Choose language (listener, first visit): church name as the heading; one line
   "Velg språk / Choose language / Alege limba / Выберите язык"; one large button per
   event language, each in its own language with a second line ("Lytt til oversettelsen",
   "Listen to the translation", "Ascultă traducerea", "Слушать перевод"); the remembered
   one in amber; below: "Pune-ți căștile. Limba aleasă rămâne salvată pe acest telefon."
   and the device code ("Telefon A7K3").
2. Listen: church name, "În direct" with an amber dot; language pill that goes back to
   screen 1; a row of amber voice bars that move only while translated audio plays and
   lie flat and grey when paused; heading "Asculți traducerea" / "Sunet oprit"; line
   "Vorbitorul vorbește acum în norvegiană"; one round 96 px amber pause/play button;
   rows "Arată și textul" and a switch "Voce la cântări"; "Ecranul rămâne aprins și se
   întunecă singur, ca sunetul să nu se oprească."; device code; outlined button
   "Am o problemă".
3. Listen and read: flowing translated text in Literata, earlier paragraph muted, current
   one white, the part still in progress in amber; "Ascunde textul"; smaller/larger text
   buttons; a bottom player bar with small voice bars, "Asculți în română", device code
   and a pause button.
4. Song: label "Cântare" with a note icon, song title, section label ("Strofa 2"), the
   translated section in Literata, "Urmează: refren" with its first line muted; a bar
   "Vocea citește versurile — O dată, la începutul strofei" with a switch.
5. Operator, before start (phone-first): church name, "Traducerea este oprită"; card
   "Microfon" with a device select, a level meter and "Se aude semnal"; card "Limbi de
   traducere" with language chips, "Adaugă o limbă" and "Vorbitorul poate vorbi română
   sau norvegiană. Limba se recunoaște singură."; a large amber "Pornește traducerea";
   card "QR permanent" with the QR, the address and "Tipărește QR-ul".
6. Operator, live (wide, also usable on a phone): heading "Traducerea merge de 42 de
   minute", church and listener count; red-outlined "Oprește traducerea"; a row "Semnale
   rapide" of large amber buttons (Ne ridicăm, Ne așezăm, Ne rugăm, Citim din Biblie,
   Pauză scurtă) plus dashed "Alt mesaj"; left column cards: Microfon (meter, "Vorbitorul
   vorbește acum română"), Limbi (per language: listeners, or "în așteptare"), Cântări
   (worship connection), Line-out; right: "Ascultători" with filters "Toți" / "Cu
   probleme" and a table Cod, Nume, Limbă, Stare, Telefon, Întârziere. A listener with a
   problem is tinted, shows a plain-language cause and advice, "Marchează rezolvat", and
   the action buttons listed under LISTENERS.
7. Line-out: "Ieșire audio pentru mixer", the language very large, a level meter, "Se
   trimite sunet", three status rows (Conexiune, Dacă se întrerupe: Revine singur,
   Ecran: Rămâne aprins), a wiring hint, "Schimbă limba" and "Oprește sunetul". No text
   of the translation.
Also needed, in the same style: "Începe în curând" (listener, nothing live), sign-in,
invitation, team and settings pages, the full-screen quick-signal banner on the phone.

LANGUAGES
Listener interface in ro, nb, en, ru (English fallback for other targets). Team interface
in ro, en, nb. A parity check for the strings is part of `npm run check`.

STAGE 1 — NEXT-APP-FOUNDATION
Project layout, database and migrations, church model, health endpoint, configuration,
logging, error handling, the design tokens and base components, the two skills installed.

STAGE 2 — NEXT-ACCOUNTS
Team accounts only. First run creates the church and its owner. Roles: owner, operator.
Sign-in with passkey as the primary method (several passkeys per account, named,
removable), email + password as fallback. Invitations by email (the invited person sets
a passkey, optionally a password); no self-signup. Password reset by email. Email through
Resend from the sanctuaryvoice.com domain (RESEND_API_KEY). Rate limiting, hashed
passwords, short revocable sessions; the owner can revoke a member's sessions and
passkeys. Passkey relying-party ID is sanctuaryvoice.com so passkeys made on a test
subdomain keep working in production. No second factor by code. Leave a clean place for
single sign-on from another app later; do not build it.

STAGE 3 — NEXT-LIVE-AUDIO
The live path end to end: operator chooses a microphone and presses Start; the worker
feeds the engine; each language's translated audio is published; a listener hears it.
- Mute the target equal to the detected source (see decisions). Handle language switches.
- Reconnect/resume on engine drops and on the documented ~10-minute connection limit
  without an audible break where possible; report what is audible.
- Keeping up with a fast speaker: measure how far each language's translated audio is
  behind the speaker. If the engine delivers audio faster than real time, pace it into
  the track from a short queue; when the queue exceeds ~4 s speed playback up to 1.15×
  without changing pitch; above ~12 s jump to the live edge, log it and show it to the
  operator. Never let the delay grow without bound.
- Text: the engine's translation transcript, streamed to listeners who turned text on.
- Voice: the engine's default (speaker voice replication) or a preset voice, a church
  setting.
- Works behind this cloud environment's egress proxy and without a proxy on Render.
- Tests run against a mock engine. If an audio file is attached to this session, run one
  real end-to-end smoke with it and report first-audio time and the delay over time.

STAGE 4 — NEXT-LISTENER
The listener experience, screens 1–4 and "Începe în curând".
- Permanent address per church, sanctuaryvoice.com/<church-slug>: the printed QR never
  changes; it opens whatever is live, or the waiting screen, which starts by itself.
- No account. Each device gets a short code on first visit (4 characters, shown on
  screen), an optional name, the chosen language and the listen/read choice, remembered.
- Audio starts only after the person's tap. Wake lock keeps the screen on, dimmed.
- Reconnects by itself; after repeated breaks it switches to a low-bandwidth mode. If
  audio has not started a few seconds after joining, it shows a full-width amber button
  "Apasă aici ca să auzi".
- "Am o problemă" sends the device's technical state to the operator.

STAGE 5 — NEXT-OPERATOR
Screens 5 and 6.
- Listeners panel: per device its code, optional name, language, state in plain words
  (opened but not listening, listening, listening and reading, reading only, weak
  connection, left the app, receiving audio normally), device and browser or app version,
  and the delay.
- Delay per listener, measured for real: the server stamps the audio, the device reports
  when it played it. Show the total with thresholds as colours; on opening a listener,
  split it into translation time (same for a language) and delivery time (per device),
  and show how it changed over the service. State that headphone (Bluetooth) delay is
  not measurable.
- Remote actions on one listener: send a message to their screen (in their language),
  reconnect, play a test tone and report whether it played, switch them to text, change
  their language, low-bandwidth mode, reload the app, mark resolved. The app cannot start
  audio, change volume or connect headphones remotely: for those, the message with a
  large button is the tool.
- History per device code across services.
- Limit of listeners per service (church setting) and block a device.
- Quick signals: the church's own list (defaults: Ne ridicăm, Ne așezăm, Ne rugăm, Citim
  din Biblie, Pauză scurtă), each translated and voiced in advance for every event
  language. A tap reaches all listeners at once, bypassing the engine: a short voice cue
  in their language over the translation (which is lowered for a moment), a large banner
  that leaves by itself, vibration where the platform allows. "Anulează" for a few
  seconds withdraws the banner. "Alt mesaj" sends typed text, translated on the spot.

STAGE 6 — NEXT-WORSHIP-BRIDGE
Speak the bridge wire the church's worship app already uses, so that app needs no change.
The authoritative description is docs/BRIDGE.md in the public repo
adriancus-coder/worship-app, branch dev (read that document and its bridge tests' mock;
this is the worship app, not the old translation app).
- Implement the translation side of: one-time church pairing, the events list (answer
  with the church's single live service), connect, the /bridge socket; receive
  `setlist.sections`, `song.current` (with optional `nextLabel` / `nextHash`) and
  `song.clear`; send `bridge.ready`, `translation.partial`, `translation.final`.
- Songs: translate each section as text once per language and cache by hash; prepare its
  voice in advance; on `song.current` show screen 4 to listeners and read the section
  once in their language unless they turned "Voce la cântări" off. Nothing for the
  language equal to the song's language.
- To the worship app send the live speech translation text and, during songs, the
  translated current section, so its translation screens work in every target language.
- Pairing and status in the team settings and on screen 6.

STAGE 7 — NEXT-LINEOUT-PWA-ANDROID
- Line-out page per language (screen 7), counted as a consumer; link and QR for the team.
- Installable PWA; a printable page with the permanent QR.
- Android app with Capacitor from the same client: a workflow that builds a signed APK
  as a downloadable artifact (signing material from repository secrets only), a download
  button on the site, the permanent address opening the app when installed, audio that
  continues with the screen locked, vibration for quick signals, passkey sign-in in the
  app. Verify each of these against current platform rules and report honestly which are
  built, which are verified, and which need a real device or an account step from me.
  Report Google's current rules for apps installed outside the store.

STAGE 8 — NEXT-SHIP
- render.yaml for a NEW service on this branch with a persistent disk; it must not touch
  the existing services. List every environment variable with its purpose in
  .env.example. Step-by-step: test address next.sanctuaryvoice.com, then replacing
  production by switching the production service's branch to `next`, domain unchanged.
- docs: architecture, the live path, the bridge, operations (what to do when something
  fails during a service), privacy notes, cost per service from the providers' current
  prices (engine per language-hour; LiveKit for 30 and for 100 listeners).
- A test plan for a real service: before, during, after.

FINAL REPORT
Put the whole report inside one triple-backtick fenced code block so it can be copied in
one tap: per stage the commit SHAs and markers and what is done / partial / blocked;
`npm run check` result; the skills and agents list and where they were used; libraries
chosen and why; everything that differed from this prompt and why; what was verified for
real and what was not (devices, engine, email, LiveKit, bridge); the environment
variables I must set; the exact steps to see it running on the test address. ADDITION — LISTENER INTERFACE LANGUAGE (overrides the LANGUAGES section where they differ)
- Everything a listener sees after choosing a language is in that language: buttons,
  states, errors, "Am o problemă", quick-signal banners, operator messages, the waiting
  screen. Never show Romanian or English to a listener who chose another language.
- First visit: if the phone's language is one of the event's languages, that button is
  highlighted and listed first; the person still confirms with a tap. Otherwise no
  language is preselected.
- When the team adds a target language that has no interface strings yet, generate them
  by translation from the English strings, store them, and let the owner review and
  correct them in settings. Until generated, fall back to English, never to Romanian.
- Right-to-left languages: the listener screens must lay out correctly if such a
  language is added.
- The string parity check in `npm run check` covers ro, nb, en and ru; generated
  languages are checked for completeness at the moment they are created.
```

---

## Prompt 1 — Engine test (original prompt of this session), verbatim

> @"/root/.claude/uploads/73bd7516-aed5-5613-b4eb-3a4eb698e5bc/02576730-Cand_incercarile_vin_val_dupa_val-www.resursecrestine.ro.mp3" SANCTUARY VOICE — RUN THE ENGINE TEST FOR REAL (branch `next`)
>
> Repo: adriancus-coder/sanctuary-voice-app, branch `next` (at be00cbe). Never touch `main`
> or `dev`. Never commit keys or the recording. Never print key values.
>
> 1. Check out `next`, run `npm ci` and `npm run check`.
> 2. Keys are in this environment's variables: GEMINI_API_KEY, AZURE_SPEECH_KEY,
>    AZURE_SPEECH_REGION. Confirm by name that they are set. If one engine has no key, run
>    the other and say so.
> 3. The recording is the audio file attached to this message. Find it, convert it to the
>    format the harness needs (install ffmpeg if missing), keep it out of git.
> 4. If the engines' API hosts are blocked by the network allowlist, ask me to approve
>    exactly those hosts and nothing else.
> 5. Run:
>    npm run engine-test -- --audio <file> --targets nb,en,ro,ru --spoken ro,nb --samples-dir docs/samples
> 6. Fill docs/ENGINE-TEST.md sections 3 and 4 from out/summary.md: the measurements table,
>    the same 3 minutes of transcripts side by side per engine and target, problems seen
>    (drops, reconnects, silence gaps, what each engine does when target = spoken language),
>    and replace the provisional recommendation with one based on the measurements.
> 7. Commit only docs/ENGINE-TEST.md and docs/samples/*.mp3 (one 60-second sample per engine
>    and target, the same 60 seconds for all). Marker: NEXT-ENGINE-RESULTS. Push to `next`.
> 8. If an engine fails (region, access, quota), do not work around it: report the exact
>    error and what I must change in my account.
>
> FINAL REPORT
> Put the whole report inside one triple-backtick fenced code block: commit SHA,
> measurements table, recommendation, links to the samples, errors if any.

---

## ADDITION — listener interface language (RECOVERED)

Recovered and recorded verbatim: it is the final section of **Prompt 0** above
("ADDITION — LISTENER INTERFACE LANGUAGE (overrides the LANGUAGES section where
they differ)"). It overrides the LANGUAGES section where they differ — every
listener-facing string in the chosen language, phone-language preselection on
first visit (confirmed by a tap), generate-from-English for new target languages
with owner review and English (never Romanian) fallback, RTL layout support, and
a string-parity check in `npm run check` over ro/nb/en/ru plus completeness of
generated languages. It is a live requirement for the app-build stages, not yet
fully satisfied (tracked in `docs/PROGRESS.md`).

---

## Prompt 2 — Gemini drift analysis, verbatim

> SANCTUARY VOICE — GEMINI DRIFT ANALYSIS (no new run)
>
> Use only what the finished Gemini run left in out/gemini/<target>/ (events.jsonl,
> translation.wav). If out/ no longer exists in this VM, say so and stop; do not re-run.
>
> 1. translation.wav for nb and en: measure speech vs silence by energy in 10-second
>    windows. How many seconds are actual speech? Is the audio after the source ended
>    (the last ~20 s) speech or silence?
> 2. Real lag over time, for nb and en: anchor on content, not on bursts. Match
>    inputTranscription text to outputTranscription text (proper nouns, numbers, sentence
>    order) and report, for the source minutes 1, 5, 10, 15, 20 and 24: the time the source
>    words were spoken, the time their translation was emitted, and the difference.
>    Say clearly whether the lag grows during the service and by how much.
> 3. Find the fastest 2 minutes of the source (most words per minute) and report the lag
>    at their start and at their end.
> 4. Replace the burst-pairing lag columns in the harness with this content-anchored lag,
>    with a unit test. Commit: NEXT-ENGINE-LAG. Update docs/ENGINE-TEST.md sections 3 and 6
>    with the findings, and correct the statement that Azure's translations are faithful:
>    the transcripts in section 4 show serious errors ("prooroci" rendered as prostitutes,
>    "Domnul a zis prin Iov" as "the gentleman said to me", "încercare" as a court trial).
>    Pull with rebase before the push. No force-push, no pull request.
>
> FINAL REPORT
> One triple-backtick fenced code block: commit SHA, the lag-over-time table for nb and
> en, the answer to "does the lag grow", the speech/silence finding for the tail.

---

## Prompt 3 — Persist requirements (NEXT-SPEC process), verbatim

> Before continuing with the next stage, make the requirements permanent in the repo so no
> later session depends on this conversation:
>
> 1. Save the complete original prompt of this session, word for word, including the
>    ADDITION about the listener interface language, as docs/SPEC.md.
> 2. Create docs/PROGRESS.md: one line per stage (1–8) with its status (done / in
>    progress / not started / blocked), the commit SHAs, and what is still unverified.
>    Update it at the end of every stage.
> 3. Add a CLAUDE.md at the root of `next` that says: read docs/SPEC.md and
>    docs/PROGRESS.md first; continue at the first unfinished stage; never touch, read or
>    copy from `main` / `dev`; one change per commit with a NEXT- marker; `npm run check`
>    before every commit; never commit secrets.
> 4. Commit these three files with marker NEXT-SPEC and push. Then carry on.
> 5. From now on, re-read docs/SPEC.md at the start of each stage.

---

## Prompt 4 — ADDITION: headphones, and its CORRECTION, verbatim

Received together on 8 December 2026, after stages 1–8 were reported, in a
message that repeated Prompt 3 and then gave the addition and, directly after
it, a correction. Both are recorded word for word. **Where they differ, the
correction wins.**

```text
ADDITION — HEADPHONES (add it to docs/SPEC.md and build it in the stages it belongs to)
Goal: translated audio must not play out loud in the room from a phone's speaker.
- Android app (stage 7): detect the audio output route natively. Do not start audio
  unless wired or Bluetooth headphones are connected; show "Conectează căștile ca să
  asculți" instead. If the headphones are disconnected while listening, stop the audio
  at once and show the same message; resume by itself when they are connected again.
  Report the state to the operator. The same rule must be ready for the later iOS app.
- Web / PWA (stage 4): browsers cannot report this reliably. Before the first start show
  a step "Pune-ți căștile" with one button "Am căștile puse"; remember it for the
  service. Start at low volume and raise it over about 3 seconds. Where a browser does
  expose the output device without asking for extra permissions, use it; never block a
  listener when the state cannot be known, and never ask for microphone permission for
  this.
- Operator panel (stage 5): a listener's state includes "fără căști" when known, and
  "căști neconfirmate" when the device cannot tell.
- Line-out pages are exempt: they are meant to play into a mixer or transmitter.
- Church setting, on by default: "Cere căști pentru ascultare". All strings in every
  listener language.
```

```text
CORRECTION to the HEADPHONES addition (update docs/SPEC.md accordingly)
The headphones rule applies ONLY to the installed app (Android now, iOS later).
In the browser / PWA do nothing about headphones: no "Pune-ți căștile" step, no
"Am căștile puse" button, no volume ramp, no output-device detection. The browser
listener flow stays exactly as in the original spec.
In the operator panel show "fără căști" only for listeners using the installed app;
browser listeners get no headphone state at all.
Everything else in the addition stands: the app does not start audio without wired or
Bluetooth headphones, stops at once when they are disconnected, resumes when they are
back, line-out is exempt, and the church setting "Cere căști pentru ascultare" is on by
default.
```

### What is in force (a reading aid, not the user's words)

- **Installed app only** (Android now, the same rule ready for iOS): no audio
  unless wired or Bluetooth headphones are connected; "Conectează căștile ca să
  asculți" is shown instead; audio stops at once when they are disconnected and
  resumes by itself when they are back; the state is reported to the operator.
- **Browser and PWA** (changed 2026-12-13 at Adrian's request, after a
  listener could start the sound in a browser with the setting on): with the
  church setting on, the first play shows "Pune-ți căștile" with one button
  "Am căștile puse" (and Anulează); no sound, test tone included, before it is
  pressed. Kept in memory only: every page load or reload (including one the
  team sends) asks again; reconnecting the audio without a reload does not. It is
  the person's word, not a measurement: still no output-device detection, no
  microphone permission, no volume ramp, no headphone state reported to the
  team, no "căști neconfirmate".
- **Operator panel**: "fără căști" only for listeners using the installed app;
  browser listeners carry no headphone state.
- **Line-out** pages are exempt.
- **Church setting** "Cere căști pentru ascultare", on by default.
- The strings exist in every listener language (ro, nb, en, ru) and, for the
  team, in ro, en, nb.

---

## Standing rules (distilled from the prompts above — see CLAUDE.md)

- Work only on `dev`; **never commit to `main` directly.** `main` moves only by
  a fast-forward from `dev`, never on a Sunday. The branch `next` is retired;
  the old app is an archive (`archive/main-old-app-2026-12` and
  `archive/dev-old-app-2026-12`) and nothing is copied from it.
- Never commit secrets (API keys) or the service recording; never print key values.
- One change per commit, each with a `NEXT-` marker; run `npm run check` before every commit.
- When an engine or step fails, report the exact error and the required account/config
  change — do not work around it.
