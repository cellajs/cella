---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: search_path, pg.Client, pg.Pool, apply_retention
generate: true
---

# Sessions resolve names in public first and temporary tables last

Run `pnpm generate` after the upgrade. Its side-effects migration gives `admin_role` the default
`search_path = public, pg_temp` in the app's database and refuses a database where `runtime_role` may CREATE. A pool
or `pg.Client` the app opens outside `createPgConnection` passes the same `search_path` itself.

## What & why

`createPgConnection` pins `search_path=public,pg_temp` on every pool, `apply_retention` names `public.<table>` and
`pg_temp.moved`, and the membership trigger writes `public.actors`. Migration `99-verify` asserts the `admin_role`
setting, refuses database CREATE for `runtime_role` and refuses a schema named after a login. Why: a schema named after
the owner, or a temporary table, could shadow a table an owner session writes.

## Blast radius

Every app, through the side-effects migration. An app whose database grants `runtime_role` CREATE fails that
migration until the grant goes. An app's own SQL outside `createPgConnection` keeps the server default. No lens, no
cache bump.

## Run

No script: manual.

## Manual steps

1. Before the release, as `admin_role`: `SELECT has_database_privilege('runtime_role', current_database(), 'CREATE');` answers `false`, or revoke it first.
2. Run `pnpm generate` and commit the new `backend/drizzle/<timestamp>_side_effects` folder.
3. Give an app pool or `pg.Client` opened outside `createPgConnection` `options: '-c search_path=public,pg_temp'`.

## Verify

```sh
pnpm generate
pnpm check
```

As `admin_role`, `SHOW search_path` answers `public, pg_temp`.
