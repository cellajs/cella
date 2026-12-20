---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: apply_count_deltas, maxMergeKeySql, usage.previous_day
generate: true
---
<!-- review:unreviewed -->

# A list total takes its page, and CDC writes a flush's counters through `apply_flush_deltas`

Pass the page as the third argument of each `resolveListTotal` call in the app's own list queries: `resolveListTotal(itemsQuery, source, { limit, offset })`. Then run `pnpm generate`: the side effects replace `apply_count_deltas` with `apply_flush_deltas` and give each numbered table an update trigger of its own.

## What & why

`resolveListTotal` skips the count statement of an `exact` total when its page ends the list. CDC writes a flush's sequence range, frontiers and count deltas in one upsert through `apply_flush_deltas`, where a frontier delta is a position in the range. A numbered table's update trigger runs only when the number, the home or a publish changes. A user's first request of a day no longer waits for the active-days stamp.

## Blast radius

Every app: one generate, and a third argument per own list query. No schema, wire or `clientCacheVersion` change. In a deploy, a CDC of the release before fails its flushes once the migration ran, and its replication slot delivers them again after the restart.

## Run

No script: manual.

## Manual steps

1. Caught by the compiler. Each `resolveListTotal(itemsQuery, source)` takes a third argument with the `limit` and `offset` its items query applies: `resolveListTotal(itemsQuery, source, { limit, offset })`.
2. Not caught by the compiler. Run `pnpm generate`, with no hints. It rewrites `backend/drizzle/side-effects.sql` alone: `apply_flush_deltas` for `apply_count_deltas`, and a `<table>_number_update_trigger` beside each `<table>_number_trigger`. No hand-written SQL.
3. Not caught by the compiler. App SQL or a test that calls `apply_count_deltas` calls `apply_flush_deltas`: an `e:f:` delta is a position in the range the same deltas reserve with `sequence`, never a sequence value.
4. Caught by the compiler. An import of `maxMergeKeySql` (`#/modules/entities/counter-keys`) takes `frontierKeySql` for the frontier keys and `activityAtKeySql` for the activity stamps.
5. Not caught by the compiler. A `// fork:` copy of `active-days.ts`, `request-span.ts` or `middlewares/app.ts` drops its `await` on `usageDays` and `setRequestSpanAttributes`, which return at once.
6. Not caught by the compiler. A monitor of the app's own that took `usage.previous_day` or `usage.previous_project_day` from a user's first request of a day takes it from any request of that day: the first names `usage.day` alone.

## Verify

```sh
pnpm generate   # a second run reports the side effects unchanged
pnpm check
pnpm test
```
