---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: query/basic/, query/offline/, query/realtime/, query/enrichment/, query/react-query, query/schema-version-guard, membership-ops
roots: frontend
---

# The query folder sits in lists, writes and sync

The files of `frontend/src/query` moved into `lists/`, `writes/` and `sync/` under names that say what they hold, and the membership cache helpers moved into `modules/me`, `modules/memberships` and `modules/entities`. The codemod re-points every import, mock and written-out path in app code and renames the folder's identifiers to one word per concept in the same pass; namespace imports and mocks of `~/query/realtime/membership-ops` are hand edits.

## What & why

`basic/`, `offline/`, `realtime/` and `enrichment/` mixed list reads, queued writes and the sync engine's client half. A module's `query.ts` now imports from `~/query/lists` and `~/query/writes`, and Biome refuses an import of `~/query/sync`. Merged files: `lists/list-data.ts` (`mutate-query`, `flatten`), `writes/stx.ts` (`hlc`, `stx-utils`), `sync/on-screen.ts`, `sync/background-fill.tsx`, `lists/channel-enrichment.ts`. `membership-ops.ts` split into `me/memberships-cache.ts`, `memberships/member-refresh.ts` and `entities/channel-caches.ts`.

Each concept now has one word: a row (`RowBase`, `listRows`, `liveRows`, `removeRow`), a list page and a paged list (`ListPage`, `PagedList`, `ListData`), a cursor (`getCursor`, `moveCursor`), on screen (`isPathOnScreen`), queued (`removeQueuedUpdates`), a view (`isOpaqueView`), the answered row (`mergeAnsweredRow`) and the background fill (`BackgroundFill`, `backgroundFillQueries`). `NAMES` in the codemod holds every rename.

## Blast radius

Every app file that imports from `~/query/basic`, `~/query/offline`, `~/query/realtime` or `~/query/enrichment`, a few hundred specifiers per app. Paths and names, and the few signatures the manual steps list: no `clientCacheVersion` bump, no lens, no database change.

## Run

```sh
pnpm cella align run 20261208T1810-query-vocabulary                       # report only
pnpm cella align run 20261208T1810-query-vocabulary -- rewrite frontend   # apply
```

## Manual steps

1. Each `by hand` line of the report: an `import * as` or a `vi.mock` of `~/query/realtime/membership-ops` becomes named imports or one mock per file it names.
2. A `vi.mock` factory of `~/query/offline/hlc` or another merged file spreads `importOriginal()` where the test reads the exports it would hide.
3. `isObservedPath`, `runBackgroundFill`, `createFieldTimestamps` and `enrichWithAncestorSlugs` are no longer exported: read `isPathOnScreen`, mount `BackgroundFill`, build an stx with `createStxForUpdate`.
4. An app's own module whose `query.ts` imports `~/query/sync/**` moves that code to a file beside it, which the `query.ts` imports.
5. An import that named both `getQueryItems` and `flattenInfiniteData` names `listRows` twice: keep one. The two merged into one function, which reads typed list data and `unknown` alike.
6. `mergeAnsweredRow` takes the answered row as `answered`, the option `serverEntity` before.
7. The stream store holds `status` and `setStatus`, `state` and `setState` before; `SyncHealth.workerAway` is `cdcAway`, and `shared/sync/stream-ping` exports `cdcAwayPing`.
8. The mutation queue exports no `isPending`: `hasMutationOfRow` and `rowIdsOfMutations` take TanStack's `MutationFilters`, such as `{ status: 'pending' }` or `{ predicate: isQueued }`. `markDetailStale` takes no `refetchType`: it marks without a refetch.
9. `rangeChunkSize`, `syncChunkSize` before, is the size of a range fetch: an app `query.ts` that read it as a page size reads `pageSizeCap` from `shared/sync/sync-pace`.
10. `BaseQueryResponse` is gone: write `[QueryKey, ListData<T> | undefined]`.

## Verify

```sh
pnpm check
pnpm test
```
