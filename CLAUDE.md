# CLAUDE.md — Sanctuary Voice (`next`)

Read `docs/SPEC.md` and `docs/PROGRESS.md` first. Continue at the first
unfinished stage.

## Rules

- **Never touch, read or copy from `main` or `dev`.** Work only on `next`.
- **One change per commit**, each with a `NEXT-` marker in the message.
- **Run `npm run check` before every commit.**
- **Never commit secrets** (API keys, the service recording, any key values).

## Per-stage routine

1. Re-read `docs/SPEC.md` at the start of each stage.
2. Do the work for the first unfinished stage in `docs/PROGRESS.md`.
3. Run `npm run check`; commit with a `NEXT-` marker.
4. Update `docs/PROGRESS.md` at the end of the stage (status, commit SHAs,
   what is still unverified).
