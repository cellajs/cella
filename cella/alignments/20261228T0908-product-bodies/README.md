---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: evolutionContract, schema-evolution, syncWriteScope, session_replaced, access_changed
---
<!-- review:unreviewed -->

# A product module builds its bodies with productBodies, and a sync write spreads syncWriteOptions

An app replaces `evolutionContract.product(...)` with `productBodies(...)` from `#/core/product-bodies` in each product schema file, and `scope: syncWriteScope` with `...syncWriteOptions` in each product mutation. A mutation that spreads those options is stored until it settles and retried without a limit: the app checks that the server handles each one sent twice.

## What & why

Code without an effect is gone from the sync engine. `backend/src/core/schema-evolution/` is one file, `backend/src/core/product-bodies.ts`. A sync write is a mutation that spreads `syncWriteOptions` (scope, retry, no global toast): `hasStx` and `retrySyncWrites` are gone. A stream ends with the code `unauthorized` or `reconnect`, and the client reconnects after its backoff on either. CDC acknowledges an idle slot from its status timer.

## Blast radius

Every app with a product module. No `clientCacheVersion` bump and no database change. The CDC health report loses `slotActive`, `lastChangeAt`, the `slot_inactive` reason and the WAL lag warning; the metric `cdc.ws.messages_sent` stays. Deploy the API before the frontend: catchup now takes up to 2000 lanes.

## Run

No script: manual.

## Manual steps

1. In each product `<name>-schema.ts`, write `productBodies('<name>', { ... })` for `evolutionContract.product('<name>', { ... })` and import it from `#/core/product-bodies`; the options are the same.
2. Import `createUpdateSchema` and `batchUpdateTerms` from `#/core/product-bodies` too.
3. Call `resolveServerFieldOps(row, ops)` from `#/core/stx/resolve-update` where an operation called `<name>Contract.resolveServerFieldOps(row, ops)`: the forwarding method is gone.
4. In each product `query.ts`, write `...syncWriteOptions` (`~/query/writes/mutation-queue`) for `scope: syncWriteScope`, and delete a `retry` or a `meta.suppressGlobalErrorToast` the mutation set beside it.
5. A mutation with a `meta` of its own writes `meta: { ...syncWriteOptions.meta, ...own }`.
6. Not caught by the compiler. Read each app mutation that spread the scope without an `stx` in its variables (raak: task publish and combine drafts; projectcampus: item like and publish). It is now stored over a reload, counted as unsaved at sign-out and sent again while the server has not decided it (a network failure, a 5xx, a write conflict).
7. Where the server does not handle such a mutation sent twice, leave `syncWriteOptions` out of it and give it a scope of its own.
8. An app test that expects the stream error code `session_replaced`, `access_changed` or `resync` expects `reconnect`; the reason is in `message`.
9. An app test or bench check that waits for a replication lag of zero waits up to ten seconds longer: CDC acknowledges an idle slot once per status interval.

## Verify

```sh
pnpm check
pnpm test:registry
```

By hand, for each mutation of step 6: start it offline, reload the page, go online. The mutation is sent once the page is back, and a second send of the same variables returns the stored row or a 4xx the page shows, never a second row.
