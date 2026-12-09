---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: DATABASE_YJS_ROLE_PASSWORD, DATABASE_YJS_URL, secretConsumers, ensureRelayRole
generate: true
---

# The deploy engine makes every database login

Run `pnpm generate` after the upgrade. The relay reads its own connection string, `DATABASE_YJS_URL`, and no longer
`DATABASE_URL` or `DATABASE_YJS_ROLE_PASSWORD`. An app that pins `cella/infra/description.yml` moves `yjs` to its own
entry of `secretConsumers`. Each deployed environment needs four operator steps once, before its next deploy: drop a
`yjs_role` a release made over SQL, run `pnpm cella infra apply`, set `runtime_role` to the provider's Read level, deploy.

## What & why

`ensureDatabase` of `@cellajs/cli` 0.15.0 makes `admin_role` at the provider's level `all` and `runtime_role` and
`yjs_role` at `readonly`, and delivers the relay's connection string as `DATABASE_YJS_URL`. `createDbRoles` makes logins
on a local database only, `runtimeGrantsSql` revokes CREATE and alters no login, and `migrate-database.ts` runs the
closing block of the newest side-effects folder alone. Why: a managed database's provider decides what a login may do,
and releases that created or altered logins over SQL failed at boot.

## Blast radius

Every deployed environment: its next deploy fails, naming the cause, until steps 4 to 7 ran once. Locally,
`pnpm generate` and a restart suffice. `DATABASE_YJS_ROLE_PASSWORD` is gone, and steps 2 and 3 of
`20261207T1702-relay-login` no longer apply. No lens, no wire change.

## Run

No script: manual.

## Manual steps

1. Run `pnpm generate` and commit the new `backend/drizzle/<timestamp>_side_effects` folder.
2. If the app pins `cella/infra/description.yml`: delete the `DATABASE_YJS_ROLE_PASSWORD` entry of `runtimeSecrets`, take `yjs` out of `secretConsumers.runtime` and add `yjs: [yjs]` beside it.
3. Where a script, a test config or CI of the app starts the relay on a database of its own, set `DATABASE_YJS_URL` to a `yjs_role` connection string.
4. Per environment on a managed database: `pnpm cella infra db-open`, and if `SELECT 1 FROM pg_roles WHERE rolname = 'yjs_role'` finds a role the provider's user list does not show, run `REVOKE ALL ON SCHEMA public FROM yjs_role; DROP ROLE yjs_role;`, then `db-close`.
5. Per environment: run `pnpm cella infra apply`. It makes `yjs_role` and the `DATABASE_YJS_URL` secret, and reports the level of `runtime_role` until step 6.
6. Per environment on a managed database: set `runtime_role` to Read in the provider's console, or `scw rdb privilege set instance-id=<instance-id> region=<region> database-name=<database> user-name=runtime_role permission=readonly`.
7. Deploy right after step 6: until the release grants again, the app reads but writes nothing.

## Verify

```sh
pnpm generate
pnpm --filter cella-tools test
pnpm --filter yjs-relay test
pnpm check
```

`pnpm generate` run twice writes no second folder. After step 6, `pnpm cella infra apply` reports no database privilege
problem. After the deploy,
`SELECT usename FROM pg_stat_activity WHERE application_name LIKE 'yjs-log-listener:%'` shows `yjs_role`,
`SELECT has_database_privilege('runtime_role', current_database(), 'CREATE')` answers `f`, and a description edited in
the app saves.
