---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: killports, kill-ports, stop-vite, stop-database
---

# `pnpm stop` ends the whole dev stack, and `pnpm killports` goes

`pnpm killports` and the per-package `stop` scripts merge into `pnpm stop`, which ends this checkout's stack through
the pnpm that started it. The database container stays: `pnpm docker:down` stops it. An app replaces `pnpm killports`
in its own scripts and docs, and moves a `stop` script of an app-owned package into `pnpm stop` or a script of its own.

## What & why

`killports` ended each listener on the dev ports, which left its `tsx --watch` parent running: the next save started
the service again, and a watcher without a port never stopped. `shared/scripts/stop-stack.ts` signals the pnpm above
each listener. `frontend/vite/stop-vite.ts` is gone, and `backend/scripts/stop-database.ts` only stops the container.

## Blast radius

Every app that runs `pnpm killports`, or that relied on `pnpm stop` to stop the database container. The root `stop`
no longer runs each package's `stop` script. No lens, database or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. Replace `pnpm killports` with `pnpm stop` in the app's own scripts, docs and agent instructions.
2. Where `pnpm stop` was meant to stop the database container too, run `pnpm docker:down` after it.
3. A `stop` script in an app-owned package no longer runs from the root: delete it when it ended a dev port, which `pnpm stop` now covers, or call it from a script of its own.

## Verify

Start `pnpm dev`, then run `pnpm stop` from a second terminal: it names the pnpm it ended, and `pnpm dev` starts again
on the same ports.

```sh
pnpm check
```
