---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: appRlsTables
generate: true
---
<!-- review:unreviewed -->

# A table with a tenant_id is under RLS unless an allowlist lists it

Delete the `appRlsTables` export of `backend/src/db/product-tables.app.ts`: each table with a `tenant_id` that
`appTenantTablesOutsideRls` does not list is under RLS, with its `tenantPolicy`. Then run `pnpm generate`: the side
effects make `remove_due_tenant` a function only the owner calls.

## What & why

`classifyRlsTables` (`backend/scripts/db/runtime-privileges.ts`) reads the tables with a `tenant_id` from the catalog
and puts each one under RLS that `tenantTablesOutsideRls` does not list; product entity and Yjs tables stay under it
whatever an app lists. `appRlsTables` repeated each table's `tenantPolicy`. `classifyRlsTables` and
`runtimePrivilegesSql` take the database and return a promise. `remove_due_tenant` loses `SECURITY DEFINER`, and
`runtime_role` its EXECUTE grant: the hourly job calls it on the owner connection.

## Blast radius

Every app: one deletion and one generate. A table listed in both `appRlsTables` and `appTenantTablesOutsideRls` leaves
RLS. No app code outside template files calls the two functions. No wire change, no `clientCacheVersion` bump.

## Run

No script: manual.

## Manual steps

1. Not caught by the compiler. Delete `appRlsTables` and the imports only it used (tracy: 41 tables). Each table it
   listed keeps `tenantPolicy` in its schema. A table also in `appTenantTablesOutsideRls` now stays outside RLS: drop
   it from that allowlist to keep it under RLS.
2. Not caught by the compiler. Run `pnpm generate`, with no hints. It rewrites `backend/drizzle/side-effects.sql`
   alone: `remove_due_tenant` without `SECURITY DEFINER`. No hand-written SQL.

## Verify

```sh
pnpm generate   # a second run reports the side effects unchanged
pnpm check
pnpm test:registry
```

`tests/integration/schema-verification` passes: the release verify finds every table it listed under RLS with its one
tenant policy.
