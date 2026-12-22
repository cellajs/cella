---
breaking: true
clientCacheBump: true
caughtBy: compiler
grep: appTablesWithoutOrganizationKey, appRuntimePrivileges, grantAndVerify, verifyDatabase, organization_id, tenantPolicy
generate: true
---
<!-- review:unreviewed -->

# The release checks keys, policies and privileges in the migrations' transaction

Add `export const appTablesWithoutOrganizationKey: Record<string, string> = {};` to
`backend/src/db/product-tables.app.ts`. An app table with a `tenant_id` and an `organization_id` takes
`organizationForeignKey(table)`, or an entry in that map with its reason. The API login no longer hard-deletes a product
row, and the relay login reads product tables and `tenants` only: widen a table in `appRuntimePrivileges` where app code
needs more.

## What & why

`migrateDatabase` runs the migrations, `runtimePrivilegesSql` and `verifyDatabase` in one transaction: a finding rolls
the release back. New findings: `ancestor-key:<table>.<column>` for a tenant table without the composite key to its
organization or ancestor, `tenant-id-check`, and `policy:<name>` unless the policy's text equals `tenantPolicy`'s. Product
tables, `service_accounts`, `api_keys`, `devices` and four more lose `DELETE` for `runtime_role`; `yjs_role` loses the
channel and membership tables. A request needs none of them.

## Blast radius

Every app adds one export. raak (`demos`) and tracy (ingest and usage tables) hold tables with an `organization_id`
and no key. No fork hard-deletes a product row. `clientCacheVersion` goes from 86 to 87 for the pattern on `tenantId`
route params.

## Run

No script: manual.

## Manual steps

1. Caught by the compiler. Add `appTablesWithoutOrganizationKey` beside `appTenantTablesOutsideRls` in `backend/src/db/product-tables.app.ts`, empty.
2. Caught by the inherited test setup (`ancestor-key:<table>.organization_id`). Each app table with `tenant_id` and `organization_id` adds `organizationForeignKey(table)` to its constraints, which deletes its rows with the organization. A table whose rows outlive the organization, or that takes writes too often for a key, goes in `appTablesWithoutOrganizationKey` with its reason.
3. Caught by the inherited tests that write as `runtime_role`. Code that hard-deletes a product row, or a row of `service_accounts`, `api_keys`, `lti_installations`, `lti_contexts`, `devices`, `notification_preferences` or `active_days`, on the runtime pool either moves to the owner pool (a job, the retention run) or lists the table in `appRuntimePrivileges` with `DELETE`. The same goes for an `UPDATE` of `oauth_clients`, `passkey_challenges` or `yjs_updates`.
4. Relay code of the app that reads a channel table or `memberships` as `yjs_role` reads the claims of the API-signed token.
5. A test or script that calls `grantAndVerify(db)` or `verifyDatabase(db)` passes the migrations folder as the second argument.
6. Run `pnpm generate`: it writes an `ALTER POLICY` per RLS table and `tenants_id_check`. A tenant id outside `^[a-z0-9-]+$` fails that check: see Verify.
7. Where the app sets its own `clientCacheVersion`, raise it: a `tenantId` route param now takes 24 characters of `^[a-z0-9-]+$` at most, and answers 400 for any other.

## Verify

```sh
pnpm generate   # a second run reports no change
pnpm check
pnpm test:registry
```

On each deployed database, before the release, both return no row:

```sql
SELECT id FROM tenants WHERE id !~ '^[a-z0-9-]+$';
SELECT n.id FROM notifications n
WHERE NOT EXISTS (SELECT 1 FROM organizations o WHERE o.id = n.organization_id AND o.tenant_id = n.tenant_id);
```

The second one counts notifications of a removed tenant, which `data.sql` of
[tenant-keys-in-one-helper](../20261222T1000-tenant-keys-in-one-helper/README.md) deletes.
