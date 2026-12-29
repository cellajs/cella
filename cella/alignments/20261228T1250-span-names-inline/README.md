---
breaking: true
clientCacheBump: false
caughtBy: compiler
---
<!-- review:unreviewed -->

# A span name is a literal where the span starts

`shared/telemetry/tracing` no longer exports `cdcSpanNames`, `apiSpanNames`, `dbSpanNames` and `transactionAttributes`. An app that imports one writes the string it held, listed in the steps below.

## What & why

`shared/src/telemetry/tracing/span-names.ts` is deleted. Each of its five span names and four attribute keys had one template file as caller, no check required a span to be listed, and a monitor that reads the spans declares the strings itself. They are literals now in `record-flush.ts`, `activity-bus.ts`, `create-pg-connection.ts` and `tenant-connections.ts`, as metric names and the other attribute keys are.

## Blast radius

tracy imports `dbSpanNames` and `transactionAttributes` in `backend/bench/ingest/bodies.ts` and `backend/scripts/seeds/telemetry/generate.ts`. raak, projectcampus and edumaterials: none found in their own files. The strings a service sends are the same: no wire, database or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. `dbSpanNames.transaction` is `'db.transaction'`; `dbSpanNames.tenantWait` is `'db.tenant_wait'`.
2. `transactionAttributes.connectMs`, `.beginMs`, `.commitMs` and `.rollbackMs` are `'transaction.connect_ms'`, `'transaction.begin_ms'`, `'transaction.commit_ms'` and `'transaction.rollback_ms'`.
3. `cdcSpanNames.sendMessage` is `'cdc.message.send'`; `cdcSpanNames.createActivity` is `'cdc.activity.create'`; `apiSpanNames.activityBusReceive` is `'sync.activitybus.receive'`. All three spans are gone since [every-span-recorded-and-one-flush-span](../20261229T1135-every-span-recorded-and-one-flush-span/README.md): CDC opens `cdc.flush`.
4. tracy: apply steps 1 and 2 in both files of the blast radius and drop their import from `shared/telemetry/tracing`.

## Verify

```sh
! git grep -nE "cdcSpanNames|apiSpanNames|dbSpanNames|transactionAttributes" -- backend cdc shared
pnpm check
```
