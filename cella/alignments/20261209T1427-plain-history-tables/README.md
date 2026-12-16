---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: apply_retention, maintain_partitions, verify_side_effects, partman
generate: true
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, 7b2dad32) -->

# History tables are plain, and retention and the release verify run in TypeScript

`activities`, `seen_by` and `notifications` are plain tables keyed by `id`, and the nightly retention run deletes their aged rows through `sweepRules`. An app moves each `appPartitionConfigs` entry to `appSweepRules`, writes `isoTimestamp()` for `isoTimestampWithoutZone()`, runs `pnpm generate` and pastes `data.sql` at the top of the generated schema folder. The retention job runs `runRetention()`, and the release step checks the database with `verifyDatabase()` in `backend/scripts/db/verify-database.ts`.

## What & why

Weekly partitions dropped aged history cheaply, at the cost of composite keys, generated maintenance procedures and a verify block in SQL that was hard to review. Removed: `appPartitionConfigs`, `AppPartitionConfig`, `PartitionConfig`, `partitionConfigs`, `isoTimestampWithoutZone`, the procedures `apply_retention()` and `maintain_partitions()`, and the side effects `10-jobs` and `99-verify`. Retention deletes in batches of 1000 rows, each committed on its own. The development database image no longer loads pg_cron.

## Blast radius

Every app: one schema migration copies each partitioned table into a plain one, exports go, and the release step verifies in TypeScript. No lens and no `clientCacheVersion` change. An app with no partitioned tables of its own only generates and pastes `data.sql`.

## Run

No script: manual.

## Manual steps

1. Move each `appPartitionConfigs` entry in `backend/src/db/product-tables.app.ts` to `appSweepRules` as ``{ table, what, period, anchor, aged: ({ after }) => `<column> < now() - ${after}` }``, then delete the export.
2. A table swept by a time column that leads no index of its own gets one, or each nightly batch scans the table.
3. A table of the app's own written with `isoTimestampWithoutZone()` takes `isoTimestamp()`.
4. Run `pnpm generate`, then paste `data.sql` at the top of the new schema folder's `migration.sql`: it flattens every partitioned table of the `public` schema, the app's own included.
5. App SQL, scripts or comments that name `apply_retention()` or `maintain_partitions()` name the nightly `runRetention()`.
6. Run `pnpm docker`: the development database restarts without pg_cron.

## Verify

```sh
pnpm generate   # a second run reports no changes
pnpm check
pnpm test
```
