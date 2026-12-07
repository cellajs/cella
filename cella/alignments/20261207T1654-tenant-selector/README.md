---
breaking: true
clientCacheBump: false
caughtBy: compiler
---

# A request opens another tenant only through an organization its actor is admitted to

`tenantRead` and `tenantContext` take `{ organizationId }` where they took `{ tenantId }`. The helper maps the
organization to its tenant through the actor's bindings, for a system admin through the organization row, and answers
404 for any other. An app's own resolver from a client-named organization to its tenant goes.

## What & why

The `tenantId` option opened RLS for any id a route passed, so a query that took the tenant from an organization the
client named read another tenant's rows. The client's id now only selects among the organizations the actor holds a
binding in, and the admission check sits inside `backend/src/db/tenant-context.ts`.

## Blast radius

Breaking for app code that passes `tenantId` to `tenantRead` or `tenantContext`, on a route without `tenantGuard`: the
typecheck names each site. A route behind `tenantGuard` that passes no option is unaffected. No database, lens or
`clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. Replace `tenantRead(ctx, fn, { tenantId })` and `tenantContext(ctx, fn, { tenantId })` with `{ organizationId }`, the organization whose rows the call reads.
2. Delete a helper that reads an organization row to find the tenant for these calls (`resolve-list-tenant.ts` and its kind): the selector does it, and refuses an organization the actor is not admitted to.
3. Where a loop runs over `ctx.var.memberships`, skip an organization absent from `ctx.var.actor.bindings`, whose sign-in policy refuses the session: the selector answers it 404.

## Verify

```sh
pnpm check
```
