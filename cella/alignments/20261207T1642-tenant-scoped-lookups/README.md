---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: canCreateEntity, assertNotArchived
---

# Every entity lookup takes its tenant

`resolveEntity` and `resolveEntities` take a required `tenantId`, which goes into their WHERE, and refuse `user`; a slug
check calls `slugTaken`. `getValidChannel`, `resolveChannelInScope`, `findBoundHosts` and `lockBoundHostsOf` take a
context with `tenantId`, and `publicTenantRead` hands its callback `{ var: { db, tenantId } }` in place of the
transaction.

## What & why

A lookup by id or slug alone read a row of any tenant, and only an after-read compare in `resolveChannelInScope`, absent
off-guard, kept it out. The tenant now sits in the query, so a Globex path with an Acme id finds nothing. The archive
check and `canCreateEntity` answer 500 when a write below the organization runs without `orgGuard`, and the Yjs relay
reads the user's memberships in the document's tenant alone.

## Blast radius

Breaking for app code that calls `resolveEntity`, `resolveEntities`, the bound-host helpers or `publicTenantRead`, and
for an app's channel or product create route that mounts no `orgGuard`. No database, lens or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. Pass `tenantId` to each `resolveEntity` and `resolveEntities` call: `ctx.var.tenantId` behind `tenantGuard`, else the `tenantId` of the row that named the id (an invitation, an LTI context, a share code).
2. Replace `resolveEntity(ctx, { bySlug: true, ... })` used as a slug check with `slugTaken(ctx, { entityType, slug })`.
3. Change `publicTenantRead(tenantId, (tx) => fn({ var: { db: tx } }))` to `publicTenantRead(tenantId, (readCtx) => fn(readCtx))`, and read a channel on a public route through `getValidChannel` inside it.
4. Pass `{ var: { db: tx, tenantId } }` to `findBoundHosts` outside a request.
5. Mount `orgGuard` on every route whose write is homed below the organization.

## Verify

```sh
pnpm check
pnpm test:registry
```
