---
breaking: false
clientCacheBump: false
grep: squashIntoPendingCreate, mergeServerResponse
---

# A product's update mutation comes from `productUpdateOptions`

The attachment module builds its update mutation with `productUpdateOptions` and its prepare step with
`prepareProductUpdate`, both in `frontend/src/query/offline/product-update.ts`. A product module that copied the
attachment's update options can do the same.

## What & why

A product's update options and prepare step were about 50 lines each module copied: cancel the reads, patch the cached row, roll back on an
error unless the row was deleted meanwhile, merge the answer, read the lists again after a failure.
`productUpdateOptions` returns them from the entity type, its keys and its send functions. `prepareProductUpdate`
squashes an edit into a create or an update still queued. `ProductKeys` in `create-query-keys.ts` types the keys.

## Blast radius

Frontend only. Nothing breaks: a module's own options keep working. No database, lens or `clientCacheVersion` change.

## Run

No script: manual. An app that takes `20261208T1812-query-writes` in the same upgrade skips the steps below: that alignment states their final form.

## Manual steps

1. Replace the module's update options by `productUpdateOptions(queryClient, { entityType, keys, single, many, batchable })`.
2. Pass `derivedKeys` where the module passed them to `mergeServerResponse`.
3. Replace the hook's prepare step by `prepareProductUpdate(queryClient, keys, { tenantId, organizationId, id, ops }, createKeys)`.

## Verify

```sh
pnpm check
```

Edit a row offline, twice, and reconnect: one request leaves, and the row keeps the second edit.
