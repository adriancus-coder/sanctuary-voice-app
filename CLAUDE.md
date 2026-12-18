# CLAUDE.md — Sanctuary Voice

Read `docs/SPEC.md` and `docs/PROGRESS.md` first. Continue at the first
unfinished stage.

## Branches

- `main` is production (sanctuaryvoice.com).
- `dev` is the test branch (dev.sanctuaryvoice.com). Work happens on `dev`.
- `dev` reaches `main` only by a fast-forward from `dev`, never on a Sunday.
- The old app is preserved on `archive/main-old-app-2026-12` (its `main`) and
  `archive/dev-old-app-2026-12` (its `dev`). They are archives: nothing is
  taken from them and nothing is committed to them.
- The branch `next` is retired. Do not work on it.

## Rules

- **Never commit to `main` directly.** Work only on `dev`.
- **One change per commit**, each with a `NEXT-` marker in the message.
- **Run `npm run check` before every commit.**
- **Never commit secrets** (API keys, the service recording, any key values).
- **When touching LiveKit code** (`livekit-client`, `@livekit/rtc-node`, tokens, the worker
  transport), use the `livekit-docs` MCP server from `.mcp.json` (https://docs.livekit.io/mcp)
  for the current LiveKit API instead of memory.

## Per-stage routine

1. Re-read `docs/SPEC.md` at the start of each stage.
2. Do the work for the first unfinished stage in `docs/PROGRESS.md`.
3. Run `npm run check`; commit with a `NEXT-` marker.
4. Update `docs/PROGRESS.md` at the end of the stage (status, commit SHAs,
   what is still unverified).
