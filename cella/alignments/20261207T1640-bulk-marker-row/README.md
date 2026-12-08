---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: sync-bulk, syncBulkMarkerPrefix, pg_logical_emit_message, bulk_write
generate: true
---

# A bulk transaction writes a marker row as its first change, as the table owner

Run `pnpm generate` after the upgrade. A hand-run backfill that opened its transaction with
`SELECT pg_logical_emit_message(true, 'sync-bulk', '<label>')` now writes
`INSERT INTO sync_bulk_markers (label) VALUES ('<label>')` as its first statement, on the admin connection. The CDC
worker ignores the old message and records such a transaction as any other.

## What & why

`runMigrations` (`backend/scripts/db/migrate-database.ts`) writes a `sync_bulk_markers` row ahead of each migration,
and the worker discards a transaction only when its first tracked change is that insert. The table is published,
owned by `admin_role`, behind the owner-only write guard, with no runtime grant. The incident names the xid and the
changes per table. Why: any login could emit the message and hide its writes from the activity history.

## Blast radius

Every app at its next deploy. `pnpm generate` writes the table, two `sync_incidents` columns and the side effects. A
security event naming an organization outside its tenant is refused. No lens, no wire change.

## Run

No script: manual.

## Manual steps

1. Run `pnpm generate` and commit the new `backend/drizzle` folders. A generate that also drops a table asks whether `sync_bulk_markers` is that table renamed: `hints.json` answers that it is new.
2. Ship this upgrade in a deploy whose migrations write no tracked rows: its own migrations run before the marker table exists, and a large backfill goes in the deploy after it.
3. Replace each `pg_logical_emit_message(true, 'sync-bulk', ...)` in an app script or runbook with the marker insert above, run as the table owner.

## Verify

After a deploy whose migration wrote tracked rows,
`SELECT reason, error, xid, discarded_changes FROM sync_incidents ORDER BY created_at DESC LIMIT 1` shows `bulk_write`
with `migrate:<name>`, its transaction id and its counts per table, and `grep -rn "sync-bulk" .` outside
`node_modules` finds nothing. `pnpm check`.
