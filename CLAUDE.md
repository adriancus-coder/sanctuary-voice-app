# CLAUDE.md — Sanctuary Voice

The eight build stages are done; work now comes from Adrian's requests. Before a change, read
only what bears on it: search `docs/PROGRESS.md` (one line per feature, what is unverified) and
`docs/HANDOFF.md` (details per feature) for the area, and the matching part of `docs/SPEC.md`.
SPEC.md keeps the original prompts word for word: where a prompt and this file differ, this
file wins.

## Branches

Adrian's rule (2027-01-01): checked work goes to `main`, and `dev` is kept identical.

- `main` is production (sanctuaryvoice.com); every push to it deploys and restarts the server.
- `dev` runs on dev.sanctuaryvoice.com.
- Work on a feature branch, open a pull request into `main`, merge it with a merge commit when
  the checks pass, then fast-forward `dev` to `main`. If `dev` has commits that `main` lacks,
  look at them first; never force-push over them.
- Do not move `main` on a Sunday or while a service is running: the restart cuts it.
- Other sessions push here too: fetch `main` and `dev` before you start and before you merge.
- The old app is preserved on `archive/main-old-app-2026-12` (its `main`) and
  `archive/dev-old-app-2026-12` (its `dev`). They are archives: nothing is
  taken from them and nothing is committed to them.
- The branch `next` is gone. Older documents that say `next` record history.

## Rules

- **One change per commit.** The subject starts with the feature's marker in CAPS
  (`LIVE-STATUS: short description`); the old `NEXT-` prefix is not needed.
- **Run `npm run check` before every commit.**
- **Never commit secrets** (API keys, the service recording, any key values).
- **When touching LiveKit code** (`livekit-client`, `@livekit/rtc-node`, tokens, the worker
  transport), use the `livekit-docs` MCP server from `.mcp.json` (https://docs.livekit.io/mcp)
  for the current LiveKit API instead of memory.
- After a feature, add or update its line in `docs/PROGRESS.md` (status, commit SHAs, what is
  still unverified).
