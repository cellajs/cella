---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: loggedAgainTables, verify_side_effects, NO FORCE ROW LEVEL SECURITY, apply_retention, maintain_partitions
generate: true
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, a73414bb) -->

# Squash the migration history into one baseline

The template replaced its 140 migration folders with one baseline of the whole schema, and every app squashes its own `backend/drizzle` the same way: `pnpm generate --squash`, then a reconcile folder for what `compare.sql` shows between a database migrated through the old history and one built from the baseline. Squash only once every database of the app has applied the release A upgrade (`20261209T1427-plain-history-tables`): a release refuses a database behind the squash.

## What & why

Every side-effects folder restated every block, so the history held 51 full copies that each fresh database replayed. `pnpm generate --squash` writes the baseline, whose first line names the newest folder it replaces. The migrate step records the baseline as applied in a database that applied that folder, runs it in an empty one, and refuses one behind. Producers lose what only the history needed: `loggedAgainTables`, `NO FORCE`, the `10-retention` drops and the `[verify_side_effects]` cut.

## Blast radius

Every app's `backend/drizzle` and every database it runs, production included. No app code breaks: an app that has not squashed yet still migrates its old history. No lens and no `clientCacheVersion` change. A local or test database behind release A starts afresh.

## Run

No script: manual.

## Manual steps

1. Before squashing, migrate one database through the old history: the development database, or a new one.
2. Run `pnpm generate --squash` and commit the baseline and side-effects folders it writes in place of the old folders.
3. Migrate a new empty database from the baseline, and the database of step 1 with the new code, which records the baseline there.
4. Run `compare.sql` on both and diff the output: `psql -X -f cella/alignments/20261209T1450-squashed-migrations/compare.sql <url>`.
5. Put a statement for each difference in a hand-written `<timestamp>_squash_reconcile/migration.sql` after the side-effects folder; `data.sql` holds the template's, which most apps share.
6. Migrate the step 1 database again and compare until both print the same lines.
7. An app producer of its own drops statements that only an older migration's objects needed.

## Verify

```sh
pnpm generate   # a second run reports no changes
pnpm check
pnpm test
```
