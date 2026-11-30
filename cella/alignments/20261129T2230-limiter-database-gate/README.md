---
breaking: false
clientCacheBump: false
grep: reserveAttempt, insuranceOf
---

# A process sets how its limiters reach the database

An app that edited `reserveAttempt` in `backend/src/middlewares/rate-limiter/helpers.ts` so that a worker of its own
counts in process memory sooner, or bounds a database count, sets that through `setLimiterDatabaseGate` at the
worker's start and reverts the file.

## What & why

`reserveAttempt` asks a gate before it counts in a database store: `away()` sends the attempt to process memory at
once, and `run(count)` runs the database count, a throw falling back to memory as before. The default asks the
database every time and runs the count as it is. The gate belongs to the process that sets it, so a worker folded into
the API under `singleVM` keeps the API's.

## Blast radius

Not breaking: an app that never edited the limiter counts as before. No lens, database or `clientCacheVersion` change.

## Manual steps

1. Move the app's condition and its deadline into a `LimiterDatabaseGate` and call `setLimiterDatabaseGate` with it where the worker starts in a process of its own.
2. Revert `backend/src/middlewares/rate-limiter/helpers.ts` to the template's text.

## Verify

```sh
pnpm check
```
