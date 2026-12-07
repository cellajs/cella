---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: appTablesWithoutTenant, tablesWithoutTenant, appFullCrudTables, organization_id, organizations_tenant_id_key
generate: true
---

# An app table with an organization_id or a key to a tenant table carries a tenant_id, or is named without one

The pinned `backend/src/db/product-tables.app.ts` exports `appTablesWithoutTenant`. Add the export, then give each app
table that has an `organization_id` or a foreign key to a table with a `tenant_id`, and no `tenant_id` of its own, a
`tenant_id` (and the tenant policy through `appRlsTables`) or an entry in that list with a comment saying why. Run
`pnpm generate`: migrating refuses a table left out, and a database whose organizations lost the unique key on
`tenant_id`.

## What & why

`classifyRlsTables` in `10-rls.migration.ts` returns `tablesWithoutTenant`, the template's four with their reasons plus
`appTablesWithoutTenant`. `99-verify` finds every table in `public` without a `tenant_id` that has an `organization_id`
or a foreign key to a table with one, and fails `tenant-column-missing:<table>` for any not listed. It also fails
`unique-tenant:organizations` without a unique key on `organizations.tenant_id`. Why: the check covered only tables with
a `tenant_id`, and one organization per tenant is permanent.

## Blast radius

Every app: the RLS producer imports the new export, which a pinned copy lacks. Every release runs the check again. An
app whose own tables all carry a `tenant_id` lists nothing. `pnpm generate` writes a new side-effects migration. No lens
or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. Caught by the compiler. Add `export const appTablesWithoutTenant: string[] = [];` to `backend/src/db/product-tables.app.ts`.
2. On a migrated database, list the tables the check would refuse: `SELECT c.relname FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') AND NOT c.relispartition AND NOT EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped) AND (EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'organization_id' AND NOT a.attisdropped) OR EXISTS (SELECT 1 FROM pg_constraint con JOIN pg_attribute a ON a.attrelid = con.confrelid AND a.attname = 'tenant_id' WHERE con.conrelid = c.oid AND con.contype = 'f'));`, minus `active_days`, `sessions`, `lti_installations` and `lti_context_memberships`.
3. Give a listed table that holds a tenant's rows a `tenant_id` and the tenant policy (`appRlsTables`), and move it out of `appFullCrudTables`.
4. Name any other in `appTablesWithoutTenant` with a comment saying why it carries no `tenant_id`.
5. Run `pnpm generate` and commit the new `backend/drizzle/<timestamp>_side_effects` folder: migrating refuses a table steps 3 and 4 missed.

## Verify

```sh
pnpm generate
pnpm --filter backend exec cross-env TEST_MODE=full vitest run tests/integration/schema-verification.test.ts
pnpm check
```
