---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: system_roles, activities, sync_state, sync_incidents, TRUNCATE, admin_only_write_row
generate: true
---

# Only the owner writes or truncates the history and system role tables

Run `pnpm generate` after the upgrade. The write guard on `system_roles`, `activities`, `sync_state` and
`sync_incidents` now admits only a role with the privileges of the table's owner, `admin_role`, and refuses a
`TRUNCATE` too. Move an app write or `TRUNCATE` of these tables that runs under another login to the admin connection.

## What & why

`admin_only_write_row` (`backend/src/db/immutability-triggers.ts`) checks `pg_has_role` against the owner of the
table, or of a partition's root, and a `BEFORE TRUNCATE` statement trigger runs the same check. `10-rls` makes
`admin_role` the owner of all four tables. Why: the guard refused `runtime_role` by name, so a login added later with
write grants passed it, and a `TRUNCATE` fired no row trigger.

## Blast radius

Every app, through the side-effects migration, which moves the four tables to `admin_role` in a database migrated as
another role, such as a local superuser. An app that writes them only through the admin connection or a superuser is
unaffected. No lens, no cache bump.

## Run

No script: manual.

## Manual steps

1. Run `pnpm generate` and commit the new `backend/drizzle/<timestamp>_side_effects` folder.
2. Move a write or `TRUNCATE` of the four tables under a login other than `admin_role` or a superuser to the admin connection.

## Verify

```sh
pnpm generate
pnpm check
```

As `admin_role`, `SELECT tablename, tableowner FROM pg_tables WHERE tablename IN ('system_roles', 'sync_state', 'sync_incidents');` lists `admin_role` for each.
