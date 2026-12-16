---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: reported-budgets
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, c483b119) -->

# The client's record of a rate limit is named after the rate limit

`~/lib/reported-budgets` is `~/lib/rate-limits`, and its exports, the shared `readBudget` and the limiter option `reportsBudget` have new names. The type check names each app site: no codemod.

## What & why

"Budget" also means the bytes of offline files and the tries of an upload, so `msUntilBudget` did not say that it waits for the API's read rate limit. The names that cross a file now say `RateLimit`. Inside the backend's rate limiter, `budget` still names the points a key has.

## Blast radius

An app whose own code paces reads with `msUntilBudget`, reads `readBudget`, or declares a limiter with `reportsBudget`. An app that only has the template's copies is unaffected. No behavior, wire or database change.

## Run

No script: manual.

## Manual steps

1. Import from `~/lib/rate-limits`: `msUntilBudget` is `rateLimitWaitMs`, `untilReadBudget` is `waitForReadRateLimit`, `onReadsHeld` is `onReadsRateLimited`, `recordReportedBudgets` is `recordRateLimits`. The arguments stay.
2. `readBudget` from `shared/sync/sync-pace` is `readRateLimit`.
3. On a backend limiter, the option `reportsBudget` is `reportsRateLimit`, and `reportBudget` from `rate-limiter/buckets` is `reportRateLimit`.

## Verify

```sh
pnpm check
```
