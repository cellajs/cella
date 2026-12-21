---
breaking: true
clientCacheBump: false
caughtBy: tests
grep: productEmbeddings, hostColumn
---
<!-- review:unreviewed -->

# Embeddings are id arrays only

An app deletes each `appConfig.productEmbeddings` entry whose `hostColumn` is no column of the host table, a single
reference read from `<hostColumn>Id` (raak: `primaryLabel` on `task`). CDC now throws at load on such an entry. The
`<x>Id` column stays as plain data, and the client looks the referenced row up in its synced list.

## What & why

An embedding could name a hydrated single reference: a `hostColumn` whose host table held only `<hostColumn>Id`. Five
template places carried that branch: the `ProductEmbedding` type, the CDC reference strip (`embedding-strip.ts`),
owned-embedding retention (`HostReference.isArray` in `retention-rules.ts`), the evolution contract's readable-id
filter, and the client patch of a hydrated object (`embedding-hosts.ts`). One app used it. An embedding is now an id
array column only.

## Blast radius

Apps with an entry whose `hostColumn` is not a host table column (raak). CDC and its unit tests that load the real
config (`parse-message.test.ts`) throw at load. The template wire, database and `clientCacheVersion` are unchanged.
Apps whose embeddings all name id array columns are unaffected.

## Run

No script: manual.

## Manual steps

1. `shared/config/config.default.ts`: delete the entry and its comment (raak: `hostColumn: 'primaryLabel'`).
2. Keep the `<x>Id` column (raak: `primaryLabelId`) as plain data. The contract no longer drops an id the writer cannot read from it: keep the app's own check (raak: the project's primary labels in `create-tasks.ts` and `update-task.ts`).
3. Stop hydrating the object (raak: `primaryLabel` in `task-schema.ts`, `hydrate-task.ts`, `task-mocks.ts`): a change to the referenced row no longer patches a cached copy. Bump the app's `clientCacheVersion` with this wire change.
4. Frontend: wherever code read the object, read the row by its id from the synced list (raak: `findLabelInCache(task.primaryLabelId)`, or the project's labels from `labelsCanonicalOptions`). Drop the optimistic rebuild, the `skipKeys` entry and the queued-key mapping for it (raak: `modules/task/query.ts`).
5. Keep the app's own cleanup for a deleted referenced row (raak: `reassignTasksFromDeletedPrimaries` in `task-queries.ts`): CDC strips ids from id arrays only.

## Verify

```sh
pnpm --filter cdc test
pnpm sdk
pnpm check
```

`rg -n '\.primaryLabel\b' frontend/src backend/src` (with the app's own column name) finds no reader of the dropped object.
