---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: appTenantTablesOutsideRls, appTablesWithoutTenant
roots: backend
---

# Each table exempt from the tenant policy carries its reason

`appTenantTablesOutsideRls` and `appTablesWithoutTenant` in the pinned `backend/src/db/product-tables.app.ts` are `Record<string, string>`, table to reason, in place of `string[]`. The codemod converts both lists and gives each table a `TODO` reason; replace each with why that table holds no tenant's rows or needs no tenant policy.

## What & why

An exemption list took a bare table name, so the shortest fix for a permission denied on a table of an organization's rows was to list it, and review saw no reason to judge. `classifyRlsTables` (`10-rls.migration.ts`) now merges each app map over the template's, whose entries state their reasons, and the verify block reads the keys.

## Blast radius

Every app: the typecheck refuses a list left as an array. An app that lists no table changes only the two types. No database, lens or `clientCacheVersion` change.

## Run

```sh
pnpm cella align run 20261208T0357-reason-per-exempt-table                      # report only
pnpm cella align run 20261208T0357-reason-per-exempt-table -- rewrite backend   # apply
```

## Manual steps

1. Run the codemod with `rewrite`, and fix each line it reports `by hand`.
2. Replace each `TODO` reason with the true one, such as "read before a tenant is known: a join finds the demo's tenant through its share code". A table you cannot give one holds a tenant's rows: give it a `tenant_id` and move it to `appRlsTables` with its tenant policy.

## Verify

```sh
pnpm cella align run 20261208T0357-reason-per-exempt-table   # 0 files to rewrite, 0 lines by hand
grep -n "TODO" backend/src/db/product-tables.app.ts          # no line
pnpm check
```
