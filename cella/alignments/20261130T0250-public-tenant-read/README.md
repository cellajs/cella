---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: servesPublicly, loadTenant, publiclyServedTenant
---

# A public read reads through publicTenantRead

`servesPublicly` is gone from `backend/src/modules/tenants/tenant-restrictions.ts`. An app's public read that loads
the tenant with `loadTenant` and refuses it with `servesPublicly` reads through `publicTenantRead(tenantId, fn)` from
`backend/src/db/tenant-context.ts`, which returns undefined for a tenant that does not share with the public.

## What & why

Each public read decided by hand whether the tenant shares with the public, and `publicGuard` cannot decide it: it
also guards sign-in, metrics and OAuth routes. `publicTenantRead` checks the tenant and only then runs `fn` in that
tenant's read-only RLS transaction. A lookup by a key of no tenant (a share code, an id on the admin database) keeps
`publiclyServedTenant(table.tenantId)` in its `where`. `assertTenantPublicSharing` stays for writes that set `public`.

## Blast radius

Breaking for an app with its own public reads: each `servesPublicly` import fails the typecheck. In raak these are
`get-public-task.ts`, `get-public-tasks.ts` and `get-public-project.ts`. No lens, database or `clientCacheVersion`
change.

## Run

No script: manual.

## Manual steps

1. Caught by the compiler. In each file that imports `servesPublicly`, replace the tenant check and the reads after it:

   ```ts
   // before
   const tenant = await loadTenant(row.tenantId);
   if (!tenant || !servesPublicly(tenant)) throw new AppError(404, 'not_found', 'warn', { entityType });
   return serve(readCtx, row);

   // after
   const answer = await publicTenantRead(row.tenantId, (tx) => serve({ ...readCtx, var: { ...readCtx.var, db: tx } }, row));
   if (!answer) throw new AppError(404, 'not_found', 'warn', { entityType });
   return answer;
   ```

2. Every read that builds the answer runs inside `fn`. A read that has to stay on the admin database moves inside `fn` too, so nothing is read for a tenant that does not share.
3. Leave `publiclyServedTenant(table.tenantId)` where a lookup finds the row by a code or an id before the tenant is known, as raak's `project-queries.ts` and `task-queries.ts` do.
4. Drop the `loadTenant` import where nothing else in the file uses it.

## Verify

```sh
pnpm --filter backend ts
pnpm --filter backend exec vitest run tests/public-cascade.test.ts
pnpm check
```
