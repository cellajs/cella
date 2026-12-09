---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: database-temp, REVOKE TEMPORARY
generate: true
---

# A release accepts the TEMP a provider gives the relay

Run `pnpm generate` after the upgrade. The release verify no longer refuses a database where `yjs_role` holds TEMP and
PUBLIC does not, and the grant block no longer revokes TEMP from `yjs_role`.

## What & why

`99-verify.migration.ts` drops its `database-temp:yjs_role` check, and `runtimeGrantsSql` in `10-rls.migration.ts` its
`REVOKE TEMPORARY ON DATABASE ... FROM yjs_role`. Why: Scaleway's Read level grants the login TEMP as the database's
owner, which `admin_role` cannot take back, and the 0.51.0 production deploy failed on it. The `search_path` the relay's
connections pin keeps a temporary table from shadowing one in `public`.

## Blast radius

An app on a managed database whose Read level grants TEMP: its newest side-effects folder refuses every deploy until
`pnpm generate` writes one without the check. Any other app sees no change. No lens, no cache bump.

## Run

No script: manual.

## Manual steps

1. Run `pnpm generate` and commit the new `backend/drizzle/<timestamp>_side_effects` folder.

## Verify

```sh
pnpm generate
grep -c database-temp "$(ls -d backend/drizzle/*_side_effects | tail -1)/migration.sql"
pnpm check
```

The `grep` answers `0`.
