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

`basic/`, `offline/`, `realtime/` and `enrichment/` mixed list reads, queued writes and the sync engine's client half, and several words named one concept. A module's query file imports from `~/query/lists` and `~/query/writes`; Biome refuses `~/query/sync` there. `PATHS` in the codemod holds every moved, merged and split file, `NAMES` every rename: a row (`RowBase`, `listRows`), list data (`ListPage`, `PagedList`), a cursor (`getCursor`), queued (`removeQueuedUpdates`), the answered row (`mergeAnsweredRow`), the background fill (`BackgroundFill`).

## Blast radius

Every app file that imports from `~/query/basic`, `~/query/offline`, `~/query/realtime` or `~/query/enrichment`, a few hundred specifiers per app. Paths, names and the few signatures the manual steps list: no cache bump, no lens, no database change. A name is renamed by whole word, in strings, object keys and comments too.

## Run

```sh
pnpm cella align run 20261208T1810-query-vocabulary                       # report only
pnpm cella align run 20261208T1810-query-vocabulary -- rewrite frontend   # apply
```

## Manual steps

1. Each `by hand` line of the report: an `import * as` or a `vi.mock` of `~/query/realtime/membership-ops` becomes named imports or one mock per file it names.
2. A `vi.mock` factory of `~/query/offline/hlc` or another merged file spreads `importOriginal()` where the test reads the exports it would hide. A mocked `sourceId` no longer reaches the stx builders, which read it in their own file: the test compares with the real `sourceId`.
3. `isObservedPath`, `runBackgroundFill`, `createFieldTimestamps` and `enrichWithAncestorSlugs` are no longer exported: read `isPathOnScreen`, mount `BackgroundFill`, build an stx with `createStxForUpdate`, and leave the slugs to `initChannelEnrichment`, which enriches every channel list.
4. An app's own module whose `query.ts`, `query-*.ts` or `*-query.ts` imports `~/query/sync/**` moves that code to a file beside it, which the query file imports.
5. An app's own file left in `query/basic`, `query/offline`, `query/realtime` or `query/enrichment`, a test such as `propagation-app.test.ts`, moves beside the file it tests: the codemod moves no file. A comment inside an import list it splits is dropped: `git diff` shows each.
6. `mergeAnsweredRow` takes the answered row as `answered`, the option `serverEntity` before, and no `queryClient`.
7. The stream store holds `status` and `setStatus`, `state` and `setState` before; `SyncHealth.workerAway` is `cdcAway`, and `shared/sync/stream-ping` exports `cdcAwayPing`.
8. The mutation queue exports no `isPending`: `hasMutationOfRow` and `rowIdsOfMutations` take TanStack's `MutationFilters`, such as `{ status: 'pending' }` or `{ predicate: isQueued }`. `markDetailStale` takes no `refetchType`: it marks without a refetch.
9. `rangeChunkSize`, `syncChunkSize` before, is the size of a range fetch: an app file that read it as a page size, a `query.ts` or a page's `limit`, reads `pageSizeCap` from `shared/sync/sync-pace`.
10. `BaseQueryResponse` is gone: write `[QueryKey, ListData<T> | undefined]`.

## Verify

```sh
pnpm check
pnpm test
```
