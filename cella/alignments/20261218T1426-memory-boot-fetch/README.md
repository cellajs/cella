---
breaking: true
clientCacheBump: false
caughtBy: compiler
---
<!-- review:unreviewed -->

# A memory boot gives its `fetch` at once

`MemoryBoot.loadFetch` in `frontend/src/lib/memory-boot.ts` is `fetch`: an app's `memory-boot.app.ts` gives the function itself, which imports its answers on a request.

## What & why

`main.tsx` awaited `loadFetch` before anything else ran. Since the start-up chunks of 0.54.0 `main.tsx` sits in the `app` chunk, and a chunk that `loadFetch` imports imports `app` in turn: each waited for the other, and a production build stayed blank with nothing logged. The start-up now awaits no chunk: `fetch` is a plain function.

## Blast radius

An app whose `memory-boot.app.ts` sets `loadFetch`, such as one with a demo on sample answers. Any other app is unaffected. No database, wire or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. In `frontend/src/lib/memory-boot.app.ts`, replace `loadFetch: async () => …` with `fetch`, a function that awaits its own import: `fetch: async (...request) => (await import('<answers>')).answer(...request)`.

## Verify

```sh
pnpm check
pnpm --filter frontend build   # then open the memory boot's page from the built files: it renders
```
