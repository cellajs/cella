---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: appFullCrudTables, appReadOnlyTables, appRuntimeGrants, remove_due_tenant, deleteDueTenant, organizationsTable, tenantsTable, channel_counters
generate: true
roots: backend
---

# The runtime role's grants come from one map per table, `appRuntimeGrants`

The pinned `backend/src/db/product-tables.app.ts` exports `appRuntimeGrants`, the privileges `runtime_role` holds on
each app table outside RLS, in place of `appFullCrudTables` and `appReadOnlyTables`: the codemod converts both lists.
Narrow each entry to what the app's runtime code does, move test code that deletes a tenant or an organization as the
runtime role to the admin connection, and run `pnpm generate`.

## What & why

`classifyRlsTables` (`10-rls.migration.ts`) returns `runtimeGrants`, the template's map with `appRuntimeGrants` merged
last, and `99-verify` asserts that every table in `public`, a partition included, holds exactly its cells: a table no
map names holds none. EXECUTE on functions in `public` goes to `runtimeFunctions` alone. The runtime role deletes no
tenant or organization: `deleteDueTenant` calls the definer `remove_due_tenant`. Why: a lost WHERE could delete every
tenant.

## Blast radius

Every app: the RLS producer imports the new export. As the runtime role, deleting a tenant or organization, writing
`channel_counters`, deleting `product_counters`, `seen_by` or `notifications`, reading `activities` or calling an own
function in `public` fails with 42501. `pnpm generate` writes a migration. No lens.

## Run

```sh
pnpm cella align run 20261207T1609-runtime-grant-map                      # report only
pnpm cella align run 20261207T1609-runtime-grant-map -- rewrite backend   # apply
```

## Manual steps

1. Run the codemod with `rewrite`, and fix each line it reports `by hand`.
2. Narrow each `appRuntimeGrants` entry to the privileges the API, the jobs and the Yjs relay use on that table; a table only the owner writes gets `['SELECT']` or `[]`.
3. Move a test's setup or teardown that deletes a tenant or an organization through `baseDb` to the admin connection (`adminDb` of `backend/tests/helpers.ts`).
4. Run `pnpm generate` and commit the new `backend/drizzle/<timestamp>_side_effects` folder.

## Verify

```sh
pnpm cella align run 20261207T1609-runtime-grant-map   # 0 files to rewrite, 0 lines by hand
pnpm generate
pnpm test:core:runtime                                  # no test fails with permission denied (42501)
pnpm check
```
