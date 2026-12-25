---
breaking: true
clientCacheBump: true
caughtBy: compiler
generate: true
grep: tenantId, tenant_id, TenantId, TenantOrgIdsContext, requestOrganization(, resolveChannelInTenant, createSecondOrg, /tenants/, app.tenant_id, tenantOrgParamSchema, tenantOnlyParamSchema, tenantIdSchema, nanoidTenant, mockTenantId, benchTenantId, findOrganizationByTenant, getTenantIdForOrg, resolveQueryOrgTenantIds, organizationWildcardHandlers, batchDeleteOrganizations, YjsDocRef, connectionTenantId
---
<!-- review:unreviewed -->

# A tenant's id is its organization's id: `tenant_id` and `tenantId` go, and API paths start at `/organizations/{organizationId}`

In app code, every `tenantId` becomes the `organizationId` beside it or is deleted: table columns and keys, queries,
`ctx.var`, mount paths (`/organizations/:organizationId/<x>`), `organizationParamSchema`, SDK calls
(`path: { organizationId }`), query keys and test helpers. Then run `pnpm generate` with `hints.json` and put the two
parts of `data.sql` into the generated migration. The system admin routes keep `/tenants/{tenantId}`, whose id is the
organization's.

## What & why

A tenant holds exactly one organization, yet every row, route and token carried two ids. `tenants.id` is now the
organization's UUID, `organizations.id` references it, and rows carry `organization_id` alone. The policy compares
`organization_id` with `app.organization_id`, and `tenantGuard` admits an actor with a binding in the route's
organization. Access tokens claim `organization_id` for the resource `{apiUrl}/organizations/{id}`. The share page is
`/share/{type}#code=`.

## Blast radius

Every app: its tables, routes, queries, frontend calls and tests, one destructive migration, and `clientCacheVersion`.
At the release every OAuth grant and access token ends, and API clients, MCP client configs and LTI tools that stored a
`/tenants/{tenantId}/...` URL must take the new one.

## Run

No script: manual.

## Manual steps

1. Caught by the compiler. In each app table file, delete `tenantId` from indexes, uniques and keys the file writes itself; a key that paired `tenantId` with a column pairs `organizationId` with it (`tenantForeignKey`). A table that is no entity and held only `tenantId` takes `organizationId: uuid().notNull()` with `organizationForeignKey(table)`. Tables built with the column and constraint helpers need no edit.
2. Caught by the compiler. In backend code, `ctx.var.tenantId` is `ctx.var.organizationId`, a `{ tenantId, organizationId }` argument is `{ organizationId }`, and `eq(table.tenantId, ...)` is the organization filter. Keep an organization filter in every product query: the policy repeats it, never replaces it.
3. Not caught by the compiler. In each `<name>-module.ts`, mount at `/organizations/:organizationId/<plural>`, a list across organizations at `/organizations/-/<plural>` (listed first), and visitor handlers at `/share/<plural>`. A string that builds or matches an API path follows: a `crossSiteRequests` matcher, a webhook URL, raw paths in tests.
4. Caught by the compiler. `tenantOrgParamSchema` is `organizationParamSchema`; `tenantOnlyParamSchema` is `tenantParamSchema`, for system admin routes alone. `TenantOrgIdsContext` is `OrganizationIdContext`, `requestOrganization(ctx)` is `requestOrganizationId(ctx)` and returns the id, and `resolveChannelInTenant` is `resolveChannelInOrganization`. `tenantIdSchema`, `nanoidTenant`, `mockTenantId` and `findOrganizationByTenant` are deleted: use the organization's id.
5. Caught by the compiler. A visitor handler reads through `visitorShareRead(ctx, { code, entityType }, read)`, which finds the organization from the link code; `visitorParamSchema` is deleted.
6. Caught by the compiler. In the frontend, SDK calls take `path: { organizationId }`, the organization route context and `QueryOrgContext` are `{ organizationId }`, and a query key or helper argument that held the tenant id drops it: `organizationQueryOptions(id)`, `fetchRange(range)`, a registered range fetch and `BackgroundFillPlace`. A canonical list calls `syncedListOptions(options)` without a second argument. `~/query/lists/org-tenant-ids` is `~/query/lists/route-organization`; `getTenantIdForOrg` and `resolveQueryOrgTenantIds` are deleted. Rows and mutation variables have no `tenantId`, and a visitor view takes `{ entityType, linkCode }` at `/share/$entityType`.
7. Caught by the compiler. Yjs: `YjsDocRef` is `YjsDocKey` (`{ entityType, entityId, organizationId }`), and `CollaborativeBlockNote` takes no `tenantId`.
8. Caught by the compiler. In tests, the shared helpers take and return no tenant id, and `createTestTenant(label)` and `createOrgUser(organizationId, label)` take no client (`createSecondOrg` is `createTestOrganization`); a tenant id fixture is a UUID, and `deleteOrganization` replaces `batchDeleteOrganizations` with a 204.
9. Not caught by the compiler. An app-owned `attachment-seed-homes.app.ts`, seed or bench file that inserts rows drops `tenantId`; one that inserts a tenant gives it the organization's id. An app that calls `requestSpanAttributes` itself (a seed, a contract test) passes `organizationId` beside `organization`: the span's `organization.id` reads that field alone.
10. Not caught by the compiler. Run `pnpm generate --hints "$(cat cella/alignments/20261223T1121-one-id/hints.json)"`, with one more `create` hint of the same shape for each column, key and index the app's own tables gain. A template table gains a key to each channel type the app declares below the organization (`<table>_<hash>_fkey` on `attachments`, `invitations`, `memberships`, `lti_contexts` and `lti_resource_links`): each takes a `create` hint of kind `foreign key`. `pnpm generate -- --explain` lists every prompt no hint covers. Then edit the generated migration as the comments in `data.sql` say: part 1 on top, part 2 after the last `DROP COLUMN "tenant_id"`. An app table that held `tenant_id` and no `organization_id` needs the add, fill and drop of part 1 (c) written for it.
11. Not caught by the compiler. Raw SQL of the app (a migration producer, a retention rule, a report) reads `organization_id`, and `current_setting('app.organization_id', true)` where it read `app.tenant_id`. A query that selected `tenant_id` has one column fewer: check each positional `GROUP BY` and `ORDER BY`, each `UNION` branch, and each cast of an id to `varchar`, which now holds a uuid.
12. Not caught by the compiler. Where the app sets its own `clientCacheVersion`, raise it.
13. Outside the repo. Tell API and MCP users the new base path, and LTI tool owners that `tool_platform.guid` and the memberships URL changed. Users consent again to each OAuth client.
14. Outside the repo. Request spans, named events and log records hold no `tenant.id`: a monitor that counted by it counts by `organization.id`. `tenant.kind` stays.

## Verify

```sh
pnpm generate --hints "$(cat cella/alignments/20261223T1121-one-id/hints.json)"   # a second run reports no change
git grep -nE "tenantId|tenant_id|app\.tenant_id" -- backend/src frontend/src shared/src cdc/src yjs/src ':!*tenants*' ':!*connections*' ':!*.md'   # only the system admin param is left
pnpm check
pnpm test:registry
pnpm test
```

On each deployed database, before the release, this returns no row; a tenant without an organization stops the
migration:

```sql
SELECT t.id FROM tenants t WHERE NOT EXISTS (SELECT 1 FROM organizations o WHERE o.tenant_id = t.id);
```
