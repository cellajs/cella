---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: runtime_role, SECURITY DEFINER, TRUNCATE, runtimeGrantsSql, verifyBlock
generate: true
---

# Every release grants the runtime role again and refuses one that holds more

Run `pnpm generate` after the upgrade. Every release now ends with the grant block of `10-rls` and the `99-verify`
assertions: a release fails while `runtime_role` holds a role attribute, a role membership, an owned object, CREATE on
the database or a schema, TRUNCATE, TRIGGER, REFERENCES or MAINTAIN on a table in `public` or the job store, or
EXECUTE on a `SECURITY DEFINER` function. Take such a privilege back before the release.

## What & why

`runtimeGrantsSql` (`10-rls.migration.ts`) and `verifyBlock` (`99-verify.migration.ts`) run in the side-effects
migration and again as the last step of `migrateDatabase`, after the job store install. Why: a restore or a provider
grant widened `runtime_role` until the next side-effect change, and nothing read its attributes, memberships, owned
objects or privileges outside table DML.

## Blast radius

Every app, at its first release after the upgrade. An app whose production `runtime_role` holds one of the listed
privileges fails that release until the privilege goes. An app SQL function with `SECURITY DEFINER` outside `public`
that PUBLIC may execute fails it too: the grant block takes EXECUTE in `public` from PUBLIC. No lens, no cache bump.

## Run

No script: manual.

## Manual steps

1. Run `pnpm generate` and commit the new `backend/drizzle/<timestamp>_side_effects` folder.
2. Before the release, as `admin_role` on production: `SELECT rolsuper, rolbypassrls, rolcreaterole, rolcreatedb, rolreplication FROM pg_roles WHERE rolname = 'runtime_role';` answers all false.
3. As `admin_role`: `SELECT roleid::regrole FROM pg_auth_members WHERE member = 'runtime_role'::regrole;` answers no row; revoke what it lists.
4. Give an app function with `SECURITY DEFINER` outside `public` `REVOKE EXECUTE ON FUNCTION <name> FROM PUBLIC` in the SQL that creates it.

## Verify

```sh
pnpm generate
pnpm check
pnpm migrate
```

`pnpm migrate` prints `Granting roles and verifying the database...` and ends without a `verification failed` error.
