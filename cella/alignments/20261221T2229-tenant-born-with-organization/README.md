---
breaking: true
clientCacheBump: true
caughtBy: compiler
grep: createTenant, useSelfCreateTenantMutation, selfCreateTenantOp, findOrphanTenant, holdsUnboundFoothold, organizationListHandlers, organizations:batch-create
---
<!-- review:unreviewed -->

# A tenant is created with its organization in one request

`createTenant` (`POST /tenants`) is gone: `batchCreateOrganizations` moves to `POST /tenants/-/organizations:batch-create`
and creates the tenant, the organization and the caller's admin membership in one tenant transaction. Call it as
`batchCreateOrganizations({ body })`, with no `path`. `tenantGuard` admits by membership only, and the backend operation
`createTenant` from `tenants/operations/create-tenant.ts` takes `(txCtx, user, { tenant, organization })`.

## What & why

A self-serve create took two requests: `createTenant` made an empty tenant, then `batchCreateOrganizations` admitted its
creator through a branch in `tenantGuard`. One request in one transaction leaves no empty tenant to reuse, so
`selfCreateTenantOp`, `findOrphanTenant`, `holdsUnboundFoothold` and `useSelfCreateTenantMutation` are deleted.
`organizationListHandlers` is renamed `organizationWildcardHandlers`. `createDemo` builds its tenant through the same
`createTenant` operation.

## Blast radius

Apps that create a tenant or an organization in their own code, or test a tenant's creator without a membership.
raak, tracy and projectcampus call none of the removed names in app-owned code; projectcampus's
`cella/docs/ANONYMOUS_SESSIONS.md` names `createTenant`. No database change. `clientCacheVersion` goes from 85 to 86 for the removed and the moved route.

## Run

No script: manual.

## Manual steps

1. Run `pnpm sdk`, then replace each `createTenant()` call followed by `batchCreateOrganizations({ path, body })` with one `batchCreateOrganizations({ body })`; the organization in its response carries the new `tenantId`.
2. Replace a backend call of the old `createTenant(ctx, { createdBy, userEmail })` or a hand-built tenant, organization and membership with `createTenant(txCtx, user, { tenant, organization })` inside `tenantWriteById(tenantId, ...)`, passing `{ db: tx, tenantId }`, as `create-demo.ts` does.
3. A test that admits a tenant's creator without a membership, or mocks `findOrganizationByTenant` for `tenantGuard`, expects a 403 instead.
4. A raw `POST /tenants` (a script, a bench seed) posts one organization item to `/tenants/-/organizations:batch-create`.

## Verify

```sh
pnpm sdk
pnpm check
```

Create an organization from the app menu: one request creates it, and the app opens its page with the creator as admin.
