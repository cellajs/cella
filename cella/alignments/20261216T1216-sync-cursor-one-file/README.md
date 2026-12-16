---
breaking: true
clientCacheBump: true
caughtBy: compiler
grep: fetchRangeAndPatch, invalidateEntityListForOrg, cacheWriteKvStorage, getCursor, moveCursor
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, 8cb72977) -->

# One file moves the sync cursor, stored with the queries it speaks for

`query/sync/sync-cursor.ts` is the only code that moves a sync cursor, in the step that writes the rows or invalidates their queries. App code that called `fetchRangeAndPatch`, `invalidateEntityListForOrg` or a method of `syncStore` calls the functions below.

## What & why

The cursor, the ranges still to read and the cached rows moved in separate files, in an order each caller had to keep. Now a cached product query holds every change up to its view's cursor, or it is invalidated. `syncStore` is a plain record without methods, and the persister stores it in the transaction that writes the queries. `cacheWriteKvStorage` is gone.

## Blast radius

An app whose own code or tests move or read a cursor, patch a range or invalidate an organization's lists. Any other app changes nothing. Cached product details are now invalidated where only lists were. `clientCacheVersion` rises; no database or API change.

## Run

No script: manual.

## Manual steps

1. `fetchRangeAndPatch(type, organizationId, tenantId, range)` is two calls: `const range = rangeOf(organizationId, type, { afterSeq, untilSeq })`, then `applyRange(range, await fetchRange(range, tenantId), 'none')`. `rangeOf` and `applyRange` come from `~/query/sync/sync-cursor`. A test that only needs the rows in the cache writes them with `writeServerRows(type, rows, organizationId)` from `~/query/sync/cache-ops`, which moves no cursor.
2. `invalidateEntityListForOrg(getEntityQueryKeys(type), organizationId, refetch)` is `invalidateView({ organizationId, productType: type }, refetch)`.
3. The methods of `syncStore` are functions of `~/query/sync/sync-store`: `getCursor` is `cursorOf`, which answers undefined for a view without a cursor, `getCatchupViews` is `catchupViews`, `trackOrg` and `removeOrg` are `keepOrgs`, `reset` is `resetSyncRecord`. Only a test calls `setCursor`: Biome refuses it elsewhere.
4. A store that used `cacheWriteKvStorage` uses `idbKvStorage`.
5. Raise the app's own `clientCacheVersion`.

## Verify

```sh
pnpm check
pnpm --filter frontend exec vitest run --project unit src/query src/modules
```
