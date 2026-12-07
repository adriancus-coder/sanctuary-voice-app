# Sanctuary Voice `next` — specification (permanent record)

This file is the authoritative, self-contained record of the instructions that
drive the `next` branch, so that no later session depends on a chat transcript.
It holds the original prompts **word for word**. Standing rules and per-stage
status live in `CLAUDE.md` and `docs/PROGRESS.md`; read all three at the start of
every stage, and re-read this file at the start of each stage.

Scope note: the prompts below are the ones captured in this engine-test / drift
working session. The project-genesis prompt that first defined the full
Sanctuary Voice rewrite — and the **listener-interface-language addition** — were
given in an earlier session and are **not** present in this session's transcript,
the `README`, or the `next` git history. They live in the project history that
this branch must not read from (`main` / `dev`). The addition is recorded below
as a flagged gap to be pasted in verbatim; it is **not** reconstructed from memory,
because this file must stay word-for-word accurate.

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

## ADDITION — listener interface language (NOT RECOVERED — paste verbatim)

> **[MISSING]** The user has referred to an addition to the original prompt about
> the **listener interface language**. Its exact wording is not present in this
> session's transcript, the `README`, or the `next` git history, and it must not be
> copied out of `main` / `dev`. Paste the addition here **word for word** (one
> `NEXT-SPEC`-marked commit) to complete this spec. Until then, treat the listener
> interface language as an unverified requirement for the app-build stage, not as
> satisfied. Do not reconstruct it from memory.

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

## Standing rules (distilled from the prompts above — see CLAUDE.md)

- Work only on `next`; **never touch, read or copy from `main` / `dev`.**
- Never commit secrets (API keys) or the service recording; never print key values.
- One change per commit, each with a `NEXT-` marker; run `npm run check` before every commit.
- When an engine or step fails, report the exact error and the required account/config
  change — do not work around it.
