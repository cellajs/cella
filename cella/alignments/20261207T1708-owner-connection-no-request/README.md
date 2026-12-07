---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: getAdminDb, getSeedDb
---

# The owner connection serves no request

`getAdminDb` and `getSeedDb` throw inside a request, and Biome refuses their import in `backend/src` outside the files
the owner override of `biome.jsonc` lists. An app moves each request path that reads through the owner to the runtime
connection (`ctx.var.db`, `tenantRead`, or `publicTenantRead` for a public read) and lists each file that needs the
owner outside a request, such as a job.

## What & why

The table owner bypasses RLS. The share link preview read through it, and an app copied the shape for its own public
reads, where a lookup that forgets its tenant answers another tenant's row. The previews now read under
`publicTenantRead`, `getAdminDb` throws when `ambientRequest()` is set, and the import passes lint only in the migrate
companion, the retention job and tests.

## Blast radius

Breaking for app code under `backend/src` that imports `getAdminDb` or `getSeedDb`: `pnpm check` names each file, and
the first request through one answers 500. Code in `backend/scripts` and `backend/tests` is unaffected. No database,
lens or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. For each file `pnpm check` names, find whether it runs inside a request.
2. A job, a migration step or a boot step that needs the owner: add the file to the `includes` of the owner override in `biome.jsonc`, the block that lists `run-retention.ts`.
3. A request path: read through `ctx.var.db`, `tenantRead` or `tenantContext`.
4. A public read on a route without `tenantGuard`: resolve the tenant from what the URL names and the runtime role reads, as share links read `channel_codes`, then read the rows under `publicTenantRead(tenantId, fn)`, and answer 404 when it returns undefined.
5. A public route that names a row by its id alone has no tenant to open: give its URL a channel code or another key that names the tenant.

## Verify

```sh
pnpm check
```

Request each moved route: a public row of a tenant that shares answers as before, one of a tenant that does not answers
404, and no answer is a 500 that names `Admin database access`.
