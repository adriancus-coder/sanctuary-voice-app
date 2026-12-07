# Sanctuary Voice — `next`

Clean-slate rewrite of Sanctuary Voice: live interpretation of church services
(speech in → translated speech and text out) for phones and the main screen.

This branch has **no shared history** with `main`. It is built from scratch in
TypeScript on the current Node LTS (Node 24) and will **later replace `main` by
switching the Render service's branch to `next`**, so the public domain never
changes. Nothing here is deployed yet.

## Requirements

- Node 24 (current LTS). Types are stripped by Node itself; there is no build step.
- API keys are read from the environment only (see `.env.example`). They are
  never committed, and neither are recordings of a service.

## Commands

```bash
npm install
npm run check        # typecheck + lint + tests
npm run typecheck
npm run lint
npm test
```
