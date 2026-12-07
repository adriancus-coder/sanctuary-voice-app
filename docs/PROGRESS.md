# Sanctuary Voice `next` — progress

One line per stage. Update at the end of every stage: status, commit SHAs,
and what is still unverified.

Status values: **done** / **in progress** / **not started** / **blocked**.

> Derivation note: the stage list below is reconstructed from the `next` commit
> history and the prompts in `docs/SPEC.md`. The **canonical 1–8 stage
> definitions belong to the project-genesis prompt, which is not present on
> `next`** (it is in history this branch must not read). Stages 1–7 map to real
> commits and are authoritative as to *what was done*; the numbering and the
> stage-8 scope are provisional — confirm/replace them when the genesis prompt
> (and the listener-interface-language addition) is pasted into `docs/SPEC.md`.

| # | Stage | Status | Commit(s) | Still unverified |
|---|-------|--------|-----------|------------------|
| 1 | Scaffold: orphan `next`, TypeScript on Node 24, ESLint, `npm run check` | done | `3a31b07` NEXT-INIT | — |
| 2 | Engine benchmark harness (engine-agnostic, mock unit test) | done | `cc6987c` NEXT-ENGINE-TEST | — |
| 3 | docs/ENGINE-TEST.md: support table, method, provisional recommendation | done | `be00cbe` NEXT-ENGINE-REPORT | superseded by measured results in stages 5–6 |
| 4 | Route engine WebSockets through egress proxy; 30 s connect timeout | done | `5ba2f02` NEXT-ENGINE-PROXY | — |
| 5 | Live measurements from the real recording | done | `a6bb2bd` NEXT-ENGINE-RESULTS (Gemini); `6ceaa89` NEXT-ENGINE-RESULTS-AZURE | Azure measured only on the **first 6:00** of a ~24 min service, not the full run; Gemini tail bounded by the 20 s finish-timeout |
| 6 | Content-anchored lag metric + unit test; Gemini drift analysis; Azure fidelity correction in §4 | done | `4772104` NEXT-ENGINE-LAG | Azure content lag **not** recomputed in-session (Azure `events.jsonl` was produced by a separate session; `out/` is git-ignored) → Azure lag cells are `n/a¹`; Gemini lag does **not** grow (0.3–2.3 s band); ~17–18 s trailing silence on nb/en is TTS padding, not backlog |
| 7 | Persist requirements: docs/SPEC.md, docs/PROGRESS.md, CLAUDE.md | in progress | NEXT-SPEC (this commit) | **Listener-interface-language addition not recovered** — placeholder left in docs/SPEC.md pending a verbatim paste; canonical 8-stage definitions likewise pending the genesis prompt |
| 8 | Build + deploy the live interpretation app: real-time backend, listener interface for phones (incl. listener interface language), main screen; then cut `main` → `next` on Render | not started | — | entire stage; scope is provisional pending the genesis prompt |

## Open gaps carried forward

- **Genesis prompt / 8-stage plan** — the authoritative project definition and
  the **listener-interface-language addition** are not on `next`. They must be
  pasted into `docs/SPEC.md` (one `NEXT-` commit) before stage 8 is planned.
  Do not reconstruct them from memory, and do not read `main` / `dev` for them.
- **Azure full-length run** — Azure was only exercised on the first 6:00 and its
  lag was never content-anchored here. A full-length Azure run with
  `events.jsonl` retained would let §3 carry real Azure lag instead of `n/a¹`.
- **Engine choice** — ENGINE-TEST §6 leans Gemini on latency + fidelity, with
  Azure's serious fidelity errors (`prooroci`→prostitutes,
  `Domnul a zis prin Iov`→"the gentleman said to me", `încercare`→court case)
  documented; confirm once Azure has a full, comparable run.
