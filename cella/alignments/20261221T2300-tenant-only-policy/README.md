---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: includeDeleted, tenantRead, tenantReadById, tenantWrite, tenantWriteById, withRlsTx, findNamedFileKeys, deletedAt
generate: true
---
<!-- review:unreviewed -->

# The tenant policy checks only the tenant: each product query filters its deleted rows

Delete every `includeDeleted` option (the compiler names each one), and pass `includeTombstones: !!range` to
`listedProductsWhere` in each product list that serves range fetches (the inherited range fetch tests name each one).
Then read the app's own product queries that go through no template filter: they return soft-deleted rows unless they
filter them. Run `pnpm generate` for the policy change.

## What & why

`tenantPolicy` (`backend/src/db/rls-helpers.ts`) matches `tenant_id` alone and `app.include_deleted` is gone, with the
`includeDeleted` option of `tenantRead`, `tenantWrite`, `tenantReadById`, `partitionByPermission` and the relay's
`withRlsTx`. `tenantTransactionOpening` takes the tenant id. `listedProductsWhere` and `findNamedFileKeys` leave
soft-deleted rows out unless `includeTombstones` is set. One existing-row rule per query is easier to follow than a
session flag that every nested read had to match with a savepoint.

## Blast radius

Every app: a migration from `pnpm generate`, and each app-owned product read under RLS that goes through no template
filter and relied on the policy now returns deleted rows. raak, tracy and projectcampus pass `includeDeleted` in their
own list, delete and merge operations. A count or search built on `listedProductsWhere` alone (raak
`countTasksByStatus`) stays right. No wire change, no `clientCacheVersion` bump.

## Run

No script: manual.

## Manual steps

1. Caught by the compiler. Delete each `includeDeleted` option. A delete keeps its tombstones through its own `isNotNull(deletedAt)` or `RETURNING`.
2. Caught by the inherited tests (`product-seq-reads`, `deleted-rows-range-fetch`). A product list that serves range fetches passes `{ includeTombstones: !!range }` to `listedProductsWhere`, as `get-attachments.ts` does. A read that hands tombstones on without a range (propagation hints, a replayed delete) passes `{ includeTombstones: true }`.
3. Not caught. In the app's own modules, read each Drizzle or raw `sql` query on a product table inside `tenantRead`, `tenantWrite`, `tenantReadById`, `tenantWriteById`, `withRlsTx` or an `onMutation` handler that goes through none of `listedProductsWhere`, `getValidProduct`, `resolveEntity`, `partitionByPermission` and `seqRangeFetch`. Each one that must not see deleted rows adds `isNull(table.deletedAt)`. `ownDraftsWhere` admits an author's own deleted drafts.
4. Not caught. A `findNamedFileKeys` call that ran in an `includeDeleted` transaction passes `includeTombstones: true`.
5. Run `pnpm generate`, with no hints: it rewrites each RLS table's tenant policy. No hand-written SQL.

## Verify

```sh
pnpm generate   # a second run reports no change
pnpm check
pnpm test:registry
```

Soft-delete one row of each app product. Its normal list (no `afterSeq`) omits it, its `GET` answers 404, and every
app route that counts, searches or exports leaves it out. A range fetch over its `seq` returns it as a tombstone.
