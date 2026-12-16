---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: seen_by, activitiesTable
generate: true
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, a0ae3201) -->

# Seen marks and notifications are unique per user, and activities lose two unread indexes

`seen_by` is keyed by `(user_id, product_id)` and has no `id` column, `notifications` holds one row per `(user_id, subject_id)` under the unique index `notifications_user_subject_index`, and `activities` drops `activities_org_id_index` and `activities_entity_type_subject_id_index`. An app generates with the hint of `hints.json`, pastes `data.sql` at the top of the new schema folder's `migration.sql`, and reads its own code for `seenByTable.id`.

## What & why

Partitions allowed no unique key without `created_at`, so `insertSeenBy` and `insertNotificationsIgnoringDuplicates` kept one row per pair with an advisory lock and a `NOT EXISTS`. Plain tables take the keys: both inserts are `ON CONFLICT DO NOTHING`, and overlapping marks of one user no longer queue. `notifications_subject_index` gives way to the unique index. The two activity indexes served the activities list API, removed in #1214.

## Blast radius

Every app: one schema migration, no lens and no `clientCacheVersion` change. App code that reads `seenByTable.id` fails to compile. An app that queries `activities` by organization or subject keeps that index itself.

## Run

No script: manual.

## Manual steps

1. Replace each `seenByTable.id` in app code with `seenByTable.userId` and `seenByTable.productId`, and drop `id` from raw `INSERT INTO seen_by` statements.
2. An app whose queries filter `activities` by `organization_id`, or by `entity_type` and `subject_id`, keeps that index with a `// fork:` edit in `activities-db.ts`.
3. Generate with the hint of `hints.json`: `cd backend && pnpm tsx scripts/generate.ts --name history_unique_keys --hints '<hints.json as one line>'`. It writes four `DROP INDEX`, the `DROP COLUMN "id"` and `ADD PRIMARY KEY` on `seen_by`, and `CREATE UNIQUE INDEX "notifications_user_subject_index"`.
4. Paste `data.sql` at the top of that `migration.sql`, above the generated statements.

## Verify

```sh
pnpm generate   # a second run reports no changes
pnpm check
pnpm test
```
