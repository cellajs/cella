---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: tenantReadById, tenantContextById
---

# A module opens a tenant by id only from a listed file

Biome refuses `tenantReadById` and `tenantContextById` in `backend/src/modules/**` outside the files listed in the
modules override of `biome.jsonc`. An app lists each of its own files whose tenant no request input names, and moves a
request path whose tenant follows from a client's organization id to `tenantRead(ctx, fn, { organizationId })`.

## What & why

After the `organizationId` selector, the shortest edit that reads another tenant was `tenantReadById(org.tenantId)`
with the organization taken from a request, and nothing in review told it apart from a job. The by-id helpers now pass
lint only in a webhook proven by its token, the internal listener, a job, a tenant read from a stored row, or one just
created.

## Blast radius

Breaking for an app module that imports either helper: `pnpm check` (Biome) names each file. Code outside
`backend/src/modules/**` and tests are unaffected. No database, lens or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. For each file `pnpm check` names, find where the tenant id comes from.
2. A webhook proven by its token, a job, the internal listener, a tenant read from a stored row or one just created: add the file to the `!backend/src/modules/...` list of the modules override in `biome.jsonc`.
3. A tenant that follows from an organization id the request names: call `tenantRead` or `tenantContext` with `{ organizationId }`, which refuses an organization the actor is not admitted to.

## Verify

```sh
pnpm check
```
