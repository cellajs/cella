---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: benchUuid, idVariant
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, c330acd7) -->

# Bench ids come from a name

An app's own `backend/bench` files build their ids with `benchUuid('<entity type>', index)`, clean a table seed by
`cleanupWhere: benchIdsWhere` where it named an `idVariant`, and import the bench's constants under camelCase names.
`seeds/attachment-home.app.ts` is deleted.

## What & why

`benchUuid` derives the UUID group from a name: `CORE_ID_VARIANTS`, `taskId`, `projectId`, `membershipId` and the
`a*` and `b*` bands go, and a seed's cleanup takes every bench id of its table. The bench seeds the channels the
hierarchy requires above an attachment itself, which replaces `seeds/attachment-home.app.ts`. `seeds/user-constants.ts`
and `seeds/attachment-constants.ts` merge into `seeds/ids.ts`, and `runYjsTyping` takes a `BenchProduct`. An app kept
its ids in a template file and placed attachments in a second one.

The seeds of the tenant, its users, their emails and sessions, the organization and its memberships are one file,
`seeds/organization.bench.ts`, which also holds their row builders. `loadtestOrganization` takes the organization it
builds, and `deleteBenchTenant` removes a bench tenant with what a run wrote in it.

## Blast radius

Breaking for an app with bench files of its own: the typecheck names each site, except a `benchUuid` call that
still passes a variant such as `'b010'`, which `grep` lists. The next seed run removes bench data seeded before the
upgrade. No schema, API or cache change.

## Run

No script: manual.

## Manual steps

1. Delete `backend/bench/seeds/attachment-home.app.ts`.
2. In each `benchUuid` call of your own, pass a name where it passed a variant: `benchUuid('label', i)`, and define helpers such as `taskId` or `projectId` in a file of your own.
3. In each table seed of your own, replace `idVariant: ...` with `cleanupWhere: benchIdsWhere`, imported from `seeds/ids`.
4. Rename the imports: `ORG_ID` to `benchOrgId`, `ORG_PATH` to `benchOrgPath` and `TOTAL_USERS` to `totalUsers` (all from `seeds/ids`), `TENANT_ID` to `benchTenantId` (from `#/utils/bench-identity`), `DB_URL` to `dbUrl`, `BASE_URL` to `baseUrl`, `SERVICES` to `healthUrls`, `TOTAL_ATTACHMENTS` to `totalAttachments`, `CHURN_BATCH_SIZE` to `churnBatchSize`, and `X_COUNTERS` and `X_HISTOGRAMS` to `xCounters` and `xHistograms`.
5. A caller of `runYjsTyping` passes a `BenchProduct` as its second argument.
6. Import `loadtestOrganization`, `loadtestOrgMembership` and `upsertBenchTenant` from `seeds/organization.bench`. `loadtestOrganization` takes `{ id, tenantId, name, slug }`, and `loadtestOrgMembership` that organization as its second argument: drop the overrides spread after them.
7. A seed with a tenant of its own calls `deleteBenchTenant(client, tenantId)` in its `cleanup`, in place of its own deletes by tenant from `activities`, `memberships`, `yjs_updates`, `yjs_documents` and `tenants`.

## Verify

```sh
pnpm cella bench --all --isolated --short
pnpm check
```
