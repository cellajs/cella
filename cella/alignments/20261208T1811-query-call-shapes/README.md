---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: createCacheFinder, pageQuery, prepareProductDelete, prepareProductUpdate, insertEntitiesIntoHome, ProductKeys, EntityQueryKeys
roots: frontend
---

# Query helpers take no query client

The helpers of `frontend/src/query` and the channel mutation options that took the query client first take none, `registerEntityQueryKeys` takes no entity type, `fetchAllPages(fetchPage, rangeChunkSize)` and `fetchRangeAndPatch` drop their last argument, and `tokenPaging(limit, (page, signal) => …)` takes the page size and hands its reader the page. `createCacheFinder` gives way to `findInCache`, `insertEntitiesIntoHome` to `writeRows`, and `prepareProductDelete` and `prepareProductUpdate` to `productDeleteVariables` and `productUpdateVariables`. The codemod rewrites each call of the exact old shape and reports the rest.

## What & why

The helpers read the app's one query client: a call passes none, and `CLIENT_FIRST` in the codemod lists each name. `hasMutationOfRow` and `rowIdsOfMutations` keep theirs. The keys carry their entity type, and `fetchRangeAndPatch` reads the keys a module registered. `fetchAllPages` reads pages of `pageSizeCap` unless told otherwise. `pageQuery` and `createCacheFinder` are gone. The two variables builders stamp the `stx` themselves. An update is queued as its own write, never folded into a queued create, and takes no create keys.

## Blast radius

Every app module whose `query.ts` started as a copy of a template module: its mutation options, list options, cache finder and write variables. Calls and imports only: no `clientCacheVersion` bump, no lens, no database change.

## Run

Run it after `20261208T1810-query-vocabulary`, whose paths and names it reads. It rewrites calls on one line or many, swaps the imports that follow and drops an import only the old calls read.

```sh
pnpm cella align run 20261208T1811-query-call-shapes                       # report only
pnpm cella align run 20261208T1811-query-call-shapes -- rewrite frontend   # apply
```

## Manual steps

1. A `queryClient` the report says nothing reads goes: a `useQueryClient()` line, or a parameter with the argument each caller passes.
2. A `productUpdateOptions` config drops `entityType`: the keys carry it.
3. A `prepareProductDelete` whose build adds a field spreads it over the answer: `variables && { ...variables, ...(quiet && { quiet }) }`, as `modules/bundle/query.ts` does.
4. A `prepareProductDelete` the report names for its list key or client becomes `productDeleteVariables({ tenantId, organizationId }, rows)`: check that a row whose create never left the device leaves the list it named.
5. A function that answered `prepareProductDelete`'s or `prepareProductUpdate`'s `PreparedVars` answers the variables or `null`, and a branch on `prepared.kind === 'run'` reads that answer.
6. A `tokenPaging` the report names takes the page size first, and its reader passes the `page` it gets where it called `pageQuery`.
7. A local only the dropped argument read, such as a test's entity type constant, goes.
8. A product's keys come from `createProductKeys<Filters>('<type>')`, a channel's and a context entity's from `createEntityKeys`: a product's `list.filtered` takes the organization id first, and a module's own `filtered` override goes. The typecheck names it at `registerEntityQueryKeys(keys, …)` and at the `keys` of `productUpdateOptions`.
9. `ProductKeys`, `EntityQueryKeys` and a module's own keys type are `EntityKeys` from `~/query/lists/create-query-keys`.

## Verify

```sh
pnpm check
pnpm test
```
