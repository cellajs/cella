---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: appTenantTablesOutsideRls, tenantTablesOutsideRls, tenant_id
generate: true
---

# Every table with a tenant_id is under RLS or named outside it

The pinned `backend/src/db/product-tables.ts` exports `appTenantTablesOutsideRls`: each table the app added with a
`tenant_id` column that stays outside the tenant policy. An app adds the export, lists those tables, and runs
`pnpm generate`.

## What & why

`classifyRlsTables` in `10-rls.migration.ts` returns `tenantTablesOutsideRls`, the template's tenant tables without a
policy grouped by reason, plus `appTenantTablesOutsideRls`. `99-verify` asserts with one catalog query that every
table in `public` with a `tenant_id` (a partition goes with its parent) is in `rlsTables` or that list, else
`tenant-table-unclassified:<table>` rolls the migration back. A table listed only for plain grants got no policy and
no question.

## Blast radius

Every app: the RLS producer imports the new export, which a pinned copy lacks. An app whose own tables with a
`tenant_id` all sit in `appRlsTables` lists nothing. `pnpm generate` writes a new side-effects migration. No lens or
`clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. Caught by the compiler. Add `export const appTenantTablesOutsideRls: string[] = [];` to `backend/src/db/product-tables.ts`.
2. List the app's tables that have a `tenant_id` column and are not in `appRlsTables` or a product entity table: `SELECT c.relname FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'tenant_id' WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') AND NOT c.relispartition;` on a migrated database, minus the template's.
3. Put each under the tenant policy (`appRlsTables`) or name it in `appTenantTablesOutsideRls` with a comment saying why it stays out.
4. Run `pnpm generate`: the side-effects migration gains the coverage check. Migrating refuses a table step 3 missed.

## Verify

```sh
pnpm generate
pnpm --filter backend exec vitest run tests/integration/schema-verification.test.ts
pnpm check
```
