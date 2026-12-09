---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: inProcess, setupGracefulShutdown, baseApp, autoInstrumentations, tracedPorts, isProduction, serviceName, createSpanStoreProcessor
---

# A service's start takes no options, and telemetry takes one service identity

A module's `service` is `{ name, start(), stop() }`: `start` takes no `port` or `inProcess` and reads
`appConfig.services[name].port`. `setupGracefulShutdown` takes `otel`. `createOtelSDK` and `createLogger` take a
`service` from `serviceIdentity`, `createSpanStoreProcessor` takes its callback, and `appBackendServices` entries say
`tracedRequests` for `baseApp`.

## What & why

Every service start repeated the standalone lifecycle behind an `inProcess` flag. `runAsService` in
`shared/src/service/service-lifecycle.ts` now runs it once for the standalone entries (`backend/src/main.ts`,
`cdc/src/main.ts`, `yjs/src/main.ts`), and the API calls each start bare under `singleVM`. `createOtelSDK` takes
`instrumentations` (the backend's list moved to `backend/src/lib/tracing.ts`); `createLogger` loses `isProduction`,
`isTest` and `formatters` and reads the mode itself.

## Blast radius

Backend only, caught by the compiler; no fork module declares a `service`, and the entries, tracing and test files are
template files. No database, lens or `clientCacheVersion` change. An app without its own service, logger or OTel SDK is
unaffected.

## Run

No script: manual.

## Manual steps

1. A module's `service.start({ port, inProcess })` becomes `start()`: read the port from `appConfig.services[name].port`, and drop its telemetry start, its wait for the API and its `setupGracefulShutdown` call, which the entry now runs.
2. An own `setupGracefulShutdown` call passes `otel` and drops `flush`, `timeoutMs` and the `otel.shutdown()` at the end of its `cleanup`.
3. An own `createOtelSDK` call passes `service` (`serviceIdentity(suffix, env)` from `shared/telemetry/service-identity`, or `{ name }` in a test) for `serviceName`, `serviceVersion` and `sink`, and drops `autoInstrumentations`, `tracedPorts`, `metricIntervalMs` and `flushOnShutdown`.
4. An own `createLogger` call passes `service` for `sink`, `serviceName` and `serviceVersion`, and drops `isProduction`, `isTest` and `formatters`; `createServiceLog` takes the identity first.
5. `createSpanStoreProcessor({ store })` becomes `createSpanStoreProcessor(store.addSpan)`, and `{ onSpanEnd }` becomes `(onSpanEnd)`.
6. An `appBackendServices` entry with `baseApp: true` says `tracedRequests: true`.
7. `cdcAttributes`, `activityAttributes` and `eventAttributes` left `shared/telemetry/tracing`: `eventAttributes` is in `#/lib/sync-metrics`.

## Verify

```sh
git grep -nE "inProcess[:?]|baseApp: true|autoInstrumentations|isProduction:|metricIntervalMs|flushOnShutdown:|createSpanStoreProcessor\(\{" -- backend cdc yjs shared frontend   # no output
pnpm check
```
