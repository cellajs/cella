---
breaking: true
clientCacheBump: true
caughtBy: compiler
grep: buildPreparedHandlers, PreparedVars, coalescedResult, squashIntoPendingCreate, squashPendingMutation, prepareProductUpdate, prepareProductDelete, insertEntitiesIntoHome, writeEntityToCache, patchEmbeddingHostsOf, getSimilarQueries
---

# A product's create, update and delete are composed of shared steps

A product module's hooks wrap their mutation in `withVariablesFrom`, and its create, update and delete options call the steps in `frontend/src/query/writes/` (`writeCreatedRows`, `productUpdateOptions` or `patchRow`, `productDeleteOptions`). `buildPreparedHandlers`, the squash helpers, `insertEntitiesIntoHome` and `writeEntityToCache` are gone, and a module calls no embedding propagation of its own.

## What & why

Queued edits of one row are folded when they are sent (`batched-update.ts`), no longer when the edit is made: `squash-utils.ts`, `PreparedVars` and `coalescedResult` went with that. The cache writes every product module copied are exported steps in `product-create.ts`, `product-update.ts` and `product-delete.ts`, which also patch the hosts `appConfig.productEmbeddings` names. No product `onMutate` cancels a list read: a list read keeps the rows of pending writes. The persister stores one record per query, hence the cache bump.

## Blast radius

Every app product module that writes its own mutation options or hooks. The template bumped `clientCacheVersion`; an app that sets its own bumps it too. No lens, no database change. The reference is `frontend/src/modules/attachment/query.ts`.

## Run

No script: manual. Run `20261208T1810-query-vocabulary` and `20261208T1811-query-call-shapes` first: the steps below use their names.

## Manual steps

1. The shared steps fit a row that sits in its home list in the shape the server sends. A module keeps its own handlers and takes only the variables builders (steps 2 to 4) for a field it caches as objects where the server sends ids, a row that lives outside its home list (a draft, a bound row in its host's thread), a write that moves a row between home lists, and a write that cascades to other rows.
2. A hook that returns `{ ...mutation, ...buildPreparedHandlers(mutation, prepare) }` returns `withVariablesFrom(mutation, toVariables)`: `toVariables` answers the variables where `prepare` answered `{ kind: 'run', vars }` and `null` where it answered a noop.
3. An update hook's `toVariables` is `({ id, ops }) => productUpdateVariables({ tenantId, organizationId }, id, ops)`, and one whose `onMutate` reads client-only fields keeps them: `({ id, ops, ...rest }) => ({ ...productUpdateVariables(context, id, ops), ...rest })`. Delete its calls of `squashIntoPendingCreate` and `squashPendingMutation`, and every branch on `coalescedResult`.
4. A delete hook's `toVariables` is `(rows) => productDeleteVariables({ tenantId, organizationId }, rows)`: it answers `null` when no row is left to delete on the server, as when each row's create never left the device.
5. A create's `onMutate` writes its optimistic rows with `writeRows(rows)`, its `onError` calls `removeCreatedRows(type, organizationId, context?.optimistic)`, and its `onSuccess` calls `writeCreatedRows(type, organizationId, { stored, optimistic })`, which enters each stored row into its home list.
6. A create that keeps its own `onSuccess` wraps each stored row in `withQueuedEdits(keys.update, row)` before it writes it: an edit queued behind the create would show the stored value until it is sent. `withQueuedEdits` writes a set delta as ids: a field cached as objects takes the module's own write.
7. An update with the standard steps becomes `productUpdateOptions({ keys, single, many, batchable, derivedKeys })`; `many` and `batchable` are optional.
8. An update with steps of its own composes them: `patchRow(type, id, ops)` in `onMutate` (it answers the row as it was), `restoreRow(previous)` in `onError`, `writeAnsweredRow(answered, { mutatedKeys })` in `onSuccess`. Each writes the row where the lists hold it: a move to another home list keeps the module's `cacheRemove` and `cacheCreate`.
9. An update that changes the answer before it writes it calls `mergeAnsweredRow({ cached, answered, mutatedKeys })` and `overwriteRows([row])`: `overwriteRows` replaces a row where it is cached and enters no list.
10. A delete with the standard steps becomes `productDeleteOptions({ keys, send })`; `send` answers `{ rejectedIds }` or nothing.
11. A delete that decides which rows come back wraps the options: its `onError` and `onSuccess` call `restoreDeletedRows(type, organizationId, rows)` and `removeDeletedRows(type, organizationId, rows)` on the rows it picks. A row goes back into its home list and the spanning list: one that sat in other lists goes back there with `cacheCreate`.
12. `insertEntitiesIntoHome(queryClient, rows)` becomes `writeRows(rows)`, and `writeEntityToCache({ entity, … })` becomes `overwriteRows([entity])`.
13. Delete the module's own calls of `patchEmbeddingHostsOf` and `invalidateEmbeddingHosts` where `patchRow`, `restoreRow`, `writeAnsweredRow`, `removeCreatedRows`, `writeCreatedRows`, `removeDeletedRows` or `restoreDeletedRows` takes over: each calls them. Beside `writeRows` or `overwriteRows` alone they stay.
14. Delete `await cancelKeepingMark(keys.list.org(organizationId))` from every product `onMutate`; the cancel of `keys.detail.byId(id)` in an update stays where the module keeps its own `onMutate`.
15. Where the module shows one list across home channels, pass that list's key as `spanningList`: `writeRows(rows, key)`, `writeCreatedRows(type, organizationId, { stored, optimistic, spanningList: key })`, `restoreDeletedRows(type, organizationId, rows, key)`, and to `productDeleteOptions` a function from the organization id to the key.
16. `getSimilarQueries(key)` becomes `queryClient.getQueriesData({ queryKey })`.
17. An edit of a row whose create is still queued is sent as an update: check each role that creates a product without update permission, and hide the edit there or grant the update.
18. Bump `clientCacheVersion` in the app's config where the app sets its own.

## Verify

```sh
pnpm check
pnpm test
```
