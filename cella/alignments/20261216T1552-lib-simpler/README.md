---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: lib/tracing, lib/otel, reportHandledError, withSpanSync, getSlotDescriptors, getChannelListQueries, recordRateLimits, reportsSpent, createSpanStore, computeSpanStats, frontendSpanNames, SyncDevtools
---
<!-- review:unreviewed -->

# The browser's OpenTelemetry tracer and the sync devtools are gone, and `lib` has one way per job

`~/lib/tracing` and `~/lib/otel` no longer exist: import `captureHandledError` (which was `reportHandledError`), `settleOrReport` and `reportUnanswered` from `~/lib/monitoring`. An item passed to `isPlacementHidden` drops its `order`.

## What & why

The tracer fed a devtools panel alone, and its trace headers named a trace no record on the page held. The sync devtools went with it, as did the span store in `shared/telemetry/tracing` and seven `@opentelemetry` packages in `frontend/package.json`. `getSlotDescriptors` is `getTools`, `getChannelListQueries` is `getChannelListQuery` per type, and `rate-limits` knows the read rate limit alone. `isTransient` in `~/lib/api` says whether a request may be sent again.

## Blast radius

Breaking for app code that names one of these. An app that names none is unaffected. No database, wire or cache change.

## Run

No script: manual.

## Manual steps

1. Caught by the compiler. Import from `~/lib/monitoring`, rename `reportHandledError` to `captureHandledError`, and unwrap `withSpanSync`.
2. Not caught. A test that mocks `~/lib/tracing` mocks `~/lib/monitoring`, with `captureHandledError`.
3. Caught by the compiler. Drop `order` from an item written only for `isPlacementHidden`.
4. Caught by the compiler. `rateLimitWaitMs('read', share)` is `rateLimitWaitMs(share)`.
5. Not caught. An app whose own frontend code imports an `@opentelemetry` package keeps it in `frontend/package.json`.
6. Not caught. A tool in a `.tabs` slot without an `order` sorts at 50, where it sorted at 0: give it one where that moves it.
7. Not caught. Without a DSN a request carries no `traceparent`: a log search that followed a page's trace id uses the request id.

## Verify

```sh
pnpm install
pnpm check
pnpm --filter frontend exec vitest run --project unit
```
