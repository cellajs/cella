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

1. A hook that returns `{ ...mutation, ...buildPreparedHandlers(mutation, prepare) }` returns `withVariablesFrom(mutation, toVariables)`: `toVariables` answers the variables where `prepare` answered `{ kind: 'run', vars }` and `null` where it answered a noop.
2. An update hook's `toVariables` is `({ id, ops }) => productUpdateVariables({ tenantId, organizationId }, id, ops)`; delete its calls of `squashIntoPendingCreate` and `squashPendingMutation`, and every branch on `coalescedResult`.
3. A delete hook's `toVariables` is `(rows) => productDeleteVariables({ tenantId, organizationId }, rows)`: it answers `null` when no row is left to delete on the server, as when each row's create never left the device.
4. A create's `onMutate` writes its optimistic rows with `writeRows(rows)`, its `onError` calls `removeCreatedRows(type, organizationId, context?.optimistic)`, and its `onSuccess` calls `writeCreatedRows(type, organizationId, { stored, optimistic })`.
5. A create that keeps its own `onSuccess` wraps each stored row in `withQueuedEdits(keys.update, row)` before it writes it: an edit queued behind the create would show the stored value until it is sent.
6. An update with the standard steps becomes `productUpdateOptions({ keys, single, many, batchable, derivedKeys })`; `many` and `batchable` are optional.
7. An update with steps of its own composes them: `patchRow(type, id, ops)` in `onMutate` (it answers the row as it was), `restoreRow(previous)` in `onError`, `writeAnsweredRow(answered, { mutatedKeys })` in `onSuccess`.
8. An update that changes the answer before it writes it calls `mergeAnsweredRow({ cached, answered, mutatedKeys })` and `overwriteRows([row])`: `overwriteRows` replaces a row where it is cached and enters no list.
9. A delete with the standard steps becomes `productDeleteOptions({ keys, send })`; `send` answers `{ rejectedIds }` or nothing.
10. A delete that decides which rows come back wraps the options: its `onError` and `onSuccess` call `restoreDeletedRows(type, organizationId, rows)` and `removeDeletedRows(type, organizationId, rows)` on the rows it picks.
11. `insertEntitiesIntoHome(queryClient, rows)` becomes `writeRows(rows)`, and `writeEntityToCache({ entity, … })` becomes `overwriteRows([entity])`.
12. Delete the module's own calls of `patchEmbeddingHostsOf` and `invalidateEmbeddingHosts` beside a create, update or delete: the steps call them.
13. Delete `await cancelKeepingMark(keys.list.org(organizationId))` from every product `onMutate`; the cancel of `keys.detail.byId(id)` in an update stays where the module keeps its own `onMutate`.
14. Where the module shows one list across home channels, pass that list's key as `spanningList` to `writeRows`, `writeCreatedRows` and `restoreDeletedRows`, and to `productDeleteOptions` a function from the organization id to that key.
15. `getSimilarQueries(key)` becomes `queryClient.getQueriesData({ queryKey })`.
16. An edit of a row whose create is still queued is sent as an update: check each role that creates a product without update permission, and hide the edit there or grant the update.
17. Bump `clientCacheVersion` in the app's config where the app sets its own.

## Verify

```sh
pnpm check
pnpm test
```
