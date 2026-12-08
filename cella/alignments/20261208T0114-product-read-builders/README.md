---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: resolveCollectionReadFilter, buildCollectionReadWhere, hasNoReadScope, requestOrganizationWhere, readClassOf, getDecisionsForAccesses, resolveViewReadStatus
---

# A product read is one builder call

A product list, count or search builds its `where` with `listedProductsWhere(ctx, table)` from `backend/src/permissions/readable-rows.ts`: the request's tenant and organization, the caller's read grants, published rows only and no bound row, with the type read off the table. The caller's own drafts read through `ownDraftsWhere(ctx, table)` and a host's bound rows through `boundRowsWhere(ctx, boundType, hostId)`, which reads the host first. `collection-scope.ts` and `row-predicates.ts` are gone: the engine in `shared` answers what an access reads as grants (`readGrants`), and `backend/src/permissions/read-grants.ts` turns grants into SQL, which Biome refuses outside `backend/src/permissions/`. In development and tests `readListPage` answers 500 for a page of product or channel rows whose request called no builder.

## What & why

A product read was five pieces an author assembled, and any could go missing without a type error. `requestOrganizationWhere` holds the tenant and organization alone, yet raak's label color lookup and projectcampus's comment search read it as a read filter: a caller learned the color of a label in a project they cannot open. Now the pieces are one call, and a forgotten call fails on the first page load or app test.

The engine also kept two readers of the policy matrix, one for a row and one for a list, which tests held equal. It now resolves an actor's grants once (`shared/src/permissions/engine/check.ts`), and the row check and the list SQL both read them. Who reads at all is the engine's answer too: a visitor and a key whose access scopes leave the type out hold no grant, and a system admin holds one on the organization.

## Blast radius

Every app list, count, search and subquery of a product table. No `clientCacheVersion` bump, no lens, no database change. `readClassOf` moved from `middlewares/range-answers.ts` to `permissions/read-class.ts`. `tenantRead` and `tenantContext` with an `organizationId` now hand `fn` a context with that organization and its tenant, so a read builder runs inside them on a route without `orgGuard`. `shared/src/permissions/engine/resolve-access.ts` is gone and `getDecisionsForAccesses` lives in `engine/check.ts`.

## Run

No script: manual.

## Manual steps

1. Each list operation replaces `requestOrganizationWhere(ctx, table, type)`, `resolveCollectionReadFilter(...)` and `buildCollectionReadWhere(...)` with `listedProductsWhere(ctx, table)`. A list that answers from a stored total asks `readsWholeChannel(readGrants(accessFrom(ctx), type, organizationId), { organization: organizationId })`, as `get-attachments.ts` does.
2. The builder takes no requested channel. A list of one channel's rows ANDs a filter of its own (`eq(table.<channel>Id, id)`, or `rowsBelowWhere` for a channel above the home), and reads the channel first with `getValidChannel(ctx, id, type, 'read')` where an unreadable channel answers 404 and never an empty list.
3. raak: `resolveProjectNarrowing` returns such a filter: `?projectId` reads the project through `getValidChannel`, `?workspaceId` keeps `inArray(table.projectId, <the caller's projects in it>)`.
4. An early return on `hasNoReadScope(filter)` goes: the condition reads no row for such a caller.
5. A read over several organizations calls the builder inside `tenantRead(ctx, (readCtx) => ..., { organizationId })` with `readCtx`, as `get-unseen-counts.ts` does.
6. A lookup or subquery that reads rows by a value a caller sends (a name, a search term) ANDs `listedProductsWhere(ctx, table)`, never `requestOrganizationWhere`, which stays for writes and rows already decided by id.
7. raak: `findLabelColorsByName` in `label-queries.ts` reads `listedProductsWhere(ctx, labelsTable)` in place of `requestOrganizationWhere(ctx, labelsTable, 'label')`, so a same-named label in a project the caller cannot read leaves their color alone. Add the attack test: such a label never sets the caller's color.
8. projectcampus: the comment subquery of the item search in `item-queries.ts` reads `listedProductsWhere(ctx, commentsTable)` in place of `requestOrganizationWhere(ctx, commentsTable)`.
9. `listedProductsWhere` holds no bound row. A read of one host's bound rows goes through `boundRowsWhere(ctx, boundType, hostId)`; a read of bound rows across hosts keeps the rows whose host id is among the hosts `listedProductsWhere(ctx, hostTable)` admits.
10. A test that imports `readClassOf` from `range-answers` imports it from `#/permissions/read-class`, and one that imports `getDecisionsForAccesses` takes it from `shared/permissions/engine/check`.
11. A test of the app's own that compiled a read filter (projectcampus `row-predicates-app.test.ts`) builds the same SQL with `listedWhere(grantsWhere(readGrants(access, type, organizationId), table, type, actorId), table)`, both from `#/permissions/read-grants`.
12. `resolveViewReadStatus(access, type, organizationId)` becomes `viewReadStatus(readGrants(access, type, organizationId), organizationId)`.

## Verify

```sh
pnpm check
DATABASE_TEST_PORT=<port> pnpm -C backend exec cross-env TEST_MODE=core vitest run
```

`pnpm check` reports no `noRestrictedImports` error, and no test answers a 500 that names a read builder.
