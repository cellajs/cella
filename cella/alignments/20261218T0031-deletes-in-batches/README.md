---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: productDeleteOptions, DeleteChannels, DeleteItems, deleteInBatches
---
<!-- review:unreviewed -->

# A long delete goes out in batches

A delete of more than `batchDeleteMax` rows (50) is sent as several requests. `productDeleteOptions` and `DeleteChannels` split on their own: their `send` answers `{ refusedIds }`. `DeleteItems` always takes `resource`.

## What & why

A batch delete route accepts 50 ids, and a selection of more failed with a validation error on every row. `deleteInBatches` (`~/query/writes/delete-in-batches`) now sends the rows 50 at a time and merges what each request refused. The maximum is one constant, `batchDeleteMax` in `shared/sync/sync-pace`, which `idsBodySchema` and `idsWithStxBodySchema` take as their default. `productDeleteOptions` lost its second type parameter.

## Blast radius

Apps with a product delete, a `DeleteChannels` dialog, a `DeleteItems` dialog without `resource`, or a batch delete mutation of their own. No wire shape or database change.

## Run

No script: manual.

## Manual steps

1. A `send` of `productDeleteOptions` or `DeleteChannels` answers the route's `{ refusedIds }`: remove a `.then` that drops it, and a second type argument of `productDeleteOptions`.
2. Pass `resource` to each `DeleteItems` the type check names.
3. A batch delete mutation of the app's own calls `deleteInBatches(rows, (batch) => batchDeleteX({ body: { ids: batch.map(({ id }) => id) } }))` in its `mutationFn`, inside `withStepUp` where it has one.
4. A route that passes its own number to `idsBodySchema` or `idsWithStxBodySchema` accepts at least 50: the client sends 50 ids per request.

## Verify

```sh
grep -rn "batchDelete[A-Z][A-Za-z]*(" frontend/src --include=*.ts --include=*.tsx   # each call sits in a send or in deleteInBatches
pnpm check
```
