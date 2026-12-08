---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: resolveCollectionReadFilter, buildCollectionReadWhere, requestScopeWhere, readClassOf
---

# A product read is one builder call

A product list, count or search builds its `where` with `readableRowsWhere(ctx, table, requested?)` from `backend/src/permissions/readable-rows.ts`, which returns `{ where, orgWide }`: the request's tenant and organization, the caller's read scope, published rows only and no bound row, with the type read off the table. A host's bound rows read through `boundRowsWhere(ctx, boundType, hostId)`, which reads the host first. Biome refuses `resolveCollectionReadFilter` and `buildCollectionReadWhere` outside `backend/src/permissions/`, and in development and tests `readListPage` answers 500 for a page of product or channel rows its request read through no builder.

## What & why

A product read was five pieces an author assembled, and any could go missing without a type error. `requestScopeWhere` holds the tenant and organization alone, yet raak's label color lookup and projectcampus's comment search read it as a read scope: a caller learned the color of a label in a project they cannot open. Now the pieces are one call, and a forgotten call fails on the first page load or app test.

## Blast radius

Every app list, count, search and subquery of a product table. No `clientCacheVersion` bump, no lens, no database change. `readClassOf` moved from `middlewares/range-answers.ts` to `permissions/read-class.ts`. `tenantRead` and `tenantContext` with an `organizationId` now hand `fn` a context with that organization and its tenant, so a read builder runs inside them on a route without `orgGuard`.

## Run

No script: manual.

## Manual steps

1. Each list operation replaces `requestScopeWhere(ctx, table, type)`, `resolveCollectionReadFilter(...)` and `buildCollectionReadWhere(...)` with `const { where, orgWide } = readableRowsWhere(ctx, table)`; a requested home channel passes as the third argument.
2. A read over several organizations calls the builder inside `tenantRead(ctx, (readCtx) => ..., { organizationId })` with `readCtx`, as `get-unseen-counts.ts` does.
3. A lookup or subquery that reads rows by a value a caller sends (a name, a search term) ANDs `readableRowsWhere(ctx, table).where`, never `requestScopeWhere`, which stays for writes and rows already decided by id.
4. raak: `findLabelColorsByName` in `label-queries.ts` reads `readableRowsWhere(ctx, labelsTable).where` in place of `requestScopeWhere(ctx, labelsTable, 'label')`, so a same-named label in a project the caller cannot read leaves their color alone. Add the attack test: such a label never sets the caller's color.
5. projectcampus: the comment subquery of the item search in `item-queries.ts` reads `readableRowsWhere(ctx, commentsTable).where` in place of `requestScopeWhere(ctx, commentsTable)`.
6. `readableRowsWhere` holds no bound row. A read of one host's bound rows goes through `boundRowsWhere(ctx, boundType, hostId)`; a read of bound rows across hosts keeps the rows whose host id is among the hosts `readableRowsWhere(ctx, hostTable).where` admits.
7. A test that imports `readClassOf` from `range-answers` imports it from `#/permissions/read-class`.

## Verify

```sh
pnpm check
DATABASE_TEST_PORT=<port> pnpm -C backend exec cross-env TEST_MODE=core vitest run
```

`pnpm check` reports no `noRestrictedImports` error, and no test answers a 500 that names a read builder.
