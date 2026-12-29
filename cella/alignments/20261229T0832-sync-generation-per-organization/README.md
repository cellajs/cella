---
breaking: true
clientCacheBump: true
caughtBy: compiler
generate: true
grep: generation, startOver, recountChannelCounters, findSyncGeneration, resyncStreams, verifyRetryMs
---
<!-- review:unreviewed -->

# The sync generation belongs to an organization, and a backfill runs outside the release

An app adds `maxReplicationLagBytes` to its `config.default.ts`, runs `pnpm generate`, raises its own `clientCacheVersion`, and reads the sync generation per organization: `organizations[id].generation` in a catchup response and `generationOf(organizationId)` in the client store. `findSyncGeneration`, `resyncStreams` and `verifyRetryMs` no longer exist.

## What & why

A rebuild of sync counters covered every organization, so one wrong counter made every browser of the deployment refetch.

- `rebuildSyncCounters(reason, organizationIds | null, details)` and `recountChannelCounters(ctx, organizationIds | null)` cover a list; the number is the `generation` key of the organization's counter row.
- `startOver(organizationIds, lanes)` resets those organizations only.
- The verify counts once a night, with 30 minutes and no retry.
- `runBackfill` (`backend/src/db/backfill.ts`) converts stored rows in batches after a release; CDC rebuilds nothing for them.
- `appConfig.maxReplicationLagBytes` replaces the constant 2 GB.

## Blast radius

Every app: the config key, `pnpm generate` (two columns, no data to move) and the `clientCacheVersion` bump. An app with its own code or tests on a catchup response, the sync store, the recount or closed streams changes those. Each open browser refetches twice on this release.

## Run

No script: manual.

## Manual steps

1. Caught by the compiler. Add `maxReplicationLagBytes: 2 * 1024 ** 3` to the app's `config.default.ts`, beside `maxStreamsPerProcess`; in production at most a fifth of the database volume.
2. Run `pnpm generate`: it adds `sync_bulk_writes.last_id` and `sync_incidents.organization_ids`. No hand-written statement.
3. Raise the app's own `clientCacheVersion`.
4. Caught by the compiler. A catchup response has no top-level `generation`: read `organizations[id].generation`, also in a test that builds a response.
5. Caught by the compiler. `syncStore.getState().generation` is `generationOf(organizationId)`, and `startOver` takes the organization ids first.
6. Caught by the compiler. `recountChannelCounters` and `rebuildSyncCounters` take the organization ids, `null` for every organization.
7. Not caught by the compiler. A test that reads the frames of a closed stream sees one more `ping` before the error frame.
8. Not caught by the compiler. `startOver` no longer invalidates every product list: check each app list that caches product rows outside an organization of the sync store.
9. Not caught by the compiler. A script that ran `pnpm sync rebuild` and relied on a timed-out request being cleared: the request now stays until CDC runs it. `pnpm sync verify` waits 30 minutes by default.
10. Not caught by the compiler. A monitor that counts the template's named events sees `sync.rebuilt`, split by reason, once per rebuilt organization, or once without an organization when all were rebuilt.
11. Not caught by the compiler. An unexpected rebuild logs `exception.type` `SyncRebuild` with its reason as the message: a monitor opens one issue per reason. An interrupted rebuild logs at info.
12. Optional. Move a migration that rewrites many rows of one table into a job that calls `runBackfill`, while the release's code reads both stored shapes.

## Verify

```sh
pnpm generate
pnpm check
pnpm test
```
