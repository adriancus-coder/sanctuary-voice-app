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
| 4 | NEXT-LISTENER — screens 1–4 + "Începe în curând", permanent `/<slug>` QR, device codes, wake lock, low-bandwidth, listener-language addition, RTL | **not started** | — | — |
| 5 | NEXT-OPERATOR — screens 5–6, listeners panel, real per-listener delay (translation vs delivery split), remote actions, quick signals bypassing the engine | **not started** | — | — |
| 6 | NEXT-WORSHIP-BRIDGE — translation side of the worship-app bridge (docs/BRIDGE.md in worship-app@dev) | **not started** | — | Requires reading `adriancus-coder/worship-app@dev` `docs/BRIDGE.md`. |
| 7 | NEXT-LINEOUT-PWA-ANDROID — line-out screen 7, PWA, Capacitor signed-APK workflow, Google sideload rules | **not started** | — | Signed APK / device behaviours need a real device + signing secrets. |
| 8 | NEXT-SHIP — render.yaml NEW service, .env.example, docs, cost per provider, test plan | **not started** | — | — |

## `npm run check`

Green as of `0ba43ce` + the engine-test merge: typecheck (server + client),
eslint, **105 tests**.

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
