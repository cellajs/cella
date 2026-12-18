---
breaking: true
clientCacheBump: false
caughtBy: compiler
---
<!-- review:unreviewed -->

# Product write helpers moved

`writeServerUpdate` moved from `move-product` to `#/modules/entities/operations/update-products` and is generic over the product type. `tombstoneRows` (`#/db/utils/tombstone-rows`) is gone: an app tombstones through `tombstoneProducts`, which takes `at` and `where`. A product's routes can share the batch create's replay label, and its delete route needs no body mock.

## What & why

Apps published rows by hand and lost `changedFields` or `requirePreconditionsChecked`. `writeServerUpdate` now sits beside the other update helpers and answers `EntityModel<K>`. `tombstoneRows` had one template caller. `tombstoneProducts` takes `at` (the moment, default now) and `where` (a condition each row must also meet), and every tombstone dispatches `<type>.deleted`. `replayedCreateLabel` and `batchUpdateTerms` hold the text every product's batch routes share, and `idsWithStxBodySchema` carries its own example.

## Blast radius

Apps that import `writeServerUpdate` or `tombstoneRows`: the compiler names each site. `tombstoneProducts` dispatches `<type>.deleted` itself: a dispatch written after `tombstoneRows` must go. No wire shape or database change.

## Run

No script: manual.

## Manual steps

1. Import `writeServerUpdate` from `#/modules/entities/operations/update-products`. A hand-written publish (`resolveServerFieldOps`, the update, then the dispatch) can call it too.
2. Replace `tombstoneRows(ctx, table, { ids, actorId, stx, at, where })` with `tombstoneProducts(ctx, { entityType, table, ids, stx, at, where })`, which stamps the context's actor, and drop the `<type>.deleted` dispatch after it.
3. A product's routes can take `replayedCreateLabel` from `#/core/x-routes` as a batch create's `200` label, append `batchUpdateTerms` from `#/core/schema-evolution/update-schema` to a batch update's `description`, and drop the body mock passed to `jsonBody(idsWithStxBodySchema(), ...)`.

## Verify

```sh
grep -rnE "tombstoneRows|tombstone-rows" backend/src   # nothing
grep -rn "writeServerUpdate" backend/src | grep "move-product'"   # nothing
pnpm check
```
