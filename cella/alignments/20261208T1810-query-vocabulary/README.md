---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: query/basic/, query/offline/, query/realtime/, query/enrichment/, query/react-query, query/schema-version-guard, membership-ops
roots: frontend
---

# The query folder sits in lists, writes and sync

The files of `frontend/src/query` moved into `lists/`, `writes/` and `sync/` under names that say what they hold, and the membership cache helpers moved into `modules/me`, `modules/memberships` and `modules/entities`. The codemod re-points every import, mock and written-out path in app code; namespace imports and mocks of `~/query/realtime/membership-ops` are hand edits.

## What & why

`basic/`, `offline/`, `realtime/` and `enrichment/` mixed list reads, queued writes and the sync engine's client half. A module's `query.ts` now imports from `~/query/lists` and `~/query/writes`, and Biome refuses an import of `~/query/sync`. Merged files: `lists/list-data.ts` (`mutate-query`, `flatten`), `writes/stx.ts` (`hlc`, `stx-utils`), `sync/on-screen.ts`, `sync/background-fill.tsx`, `lists/channel-enrichment.ts`. `membership-ops.ts` split into `me/memberships-cache.ts`, `memberships/member-refresh.ts` and `entities/channel-caches.ts`.

## Blast radius

Every app file that imports from `~/query/basic`, `~/query/offline`, `~/query/realtime` or `~/query/enrichment`, a few hundred specifiers per app. Paths only: no behavior, no `clientCacheVersion` bump, no lens, no database change.

## Run

```sh
pnpm cella align run 20261208T1810-query-vocabulary                       # report only
pnpm cella align run 20261208T1810-query-vocabulary -- rewrite frontend   # apply
```

## Manual steps

1. Each `by hand` line of the report: an `import * as` or a `vi.mock` of `~/query/realtime/membership-ops` becomes named imports or one mock per file it names.
2. A `vi.mock` factory of `~/query/offline/hlc` or another merged file spreads `importOriginal()` where the test reads the exports it would hide.
3. `isObservedPath`, `runBackgroundFill`, `createFieldTimestamps` and `enrichWithAncestorSlugs` are no longer exported: read `isViewingPath`, mount `StreamSync`, build an stx with `createStxForUpdate`.
4. An app's own module whose `query.ts` imports `~/query/sync/**` moves that code to a file beside it, which the `query.ts` imports.

## Verify

```sh
pnpm check
pnpm test
```
