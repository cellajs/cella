---
breaking: true
clientCacheBump: true
caughtBy: tests
grep: tenantsTable.name, tenant.name, tenantName, selfCreateTenantBodySchema, findConsentTargetNames, oauth_consent_target.tenant, INSERT INTO tenants
generate: true
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, 37df9922) -->

# Tenants lose their name: a tenant is named by its organization

`tenants.name` is dropped. The `Tenant` schema and the `updateTenant` body lose `name`, `createTenant` takes no body, `listTenants` sorts by `organization` and searches the organization's name and the tenant id, request spans drop `tenant.name`, and `ConsentDetails.target` becomes `ConsentDetails.organization`. An app runs `pnpm generate`, drops `name` from its own tenant inserts, and reads its code for the `grep` terms.

## What & why

A tenant holds one organization (`organizations_tenant_id_key`), and its name was the organization's name copied once at creation, which no rename kept in step. The system panel's tenants table names each row by its organization with the tenant id under it. The removal email names the organization, the `tenant-created` email the tenant id, and `findConsentOrganizationName` replaces `findConsentTargetNames`.

## Blast radius

Every app: one migration, a `clientCacheVersion` bump, no lens. A typed tenant insert with `name` fails to compile; a raw `INSERT INTO tenants (id, name)` fails when its test runs. A monitor that reads the `tenant.name` span attribute gets nothing from it.

## Run

No script: manual.

## Manual steps

1. Run `pnpm generate`: for this change it writes `ALTER TABLE "tenants" DROP COLUMN "name";` alone, with no hints.
2. Drop `name` from the app's own tenant inserts, typed and raw SQL: seeds, bench seeds and tests.
3. Raise the app's own `clientCacheVersion` by one if its config sets one.
4. Replace each read of a tenant's name with its organization's: `tenant.organization?.name` on the wire, a join on `organizations.tenant_id` in SQL.
5. Point a monitor or dashboard that reads the `tenant.name` span attribute at `organization.name`.

## Verify

```sh
pnpm generate   # a second run reports no changes
pnpm check
pnpm test
```
