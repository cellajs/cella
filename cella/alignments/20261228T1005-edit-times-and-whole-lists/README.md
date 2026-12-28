---
breaking: true
clientCacheBump: true
caughtBy: compiler
generate: true
grep: fetchAllPages, canonicalListKey, spanningList, createStxForCreate, createStxForDelete, idsWithStxBodySchema, createItemSchema, formatHlc, mockStx, derivedKeys, shareFieldKeys, registerVariablesVersion, mutationId, sourceId, propagation, cdc.replication.status
---
<!-- review:unreviewed -->

# An update alone sends stx, as edit times in milliseconds, and a whole list is read with readWholeList

An app deletes `stx` from every create, delete, share, unshare and move (request body, mutation variables, operation arguments, mocks) and keeps it on updates as `{ fieldTimestamps }` in epoch milliseconds. It reads a whole list with `readWholeList`, writes `keys.list.all(organizationId)` for the list of every home, and appends [data.sql](./data.sql) to the migration `pnpm generate` writes.

## What & why

The sync engine keeps one mechanism per job. `stx` holds `fieldTimestamps` alone, in epoch milliseconds: `mutationId`, `sourceId` and the HLC are gone, and a create sent twice is found by row id. A change frame has one shape (`afterSeq`, `untilSeq`, `rows`) without `stx`, `actorId` or `propagation`, and a client fetches its own change like any other. `fetchAllPages` and `spanningList` are gone, and `activities.stx` is dropped.

## Blast radius

Every app with a product module. Bumps `clientCacheVersion` and rewrites `stx` in every product row. Deploy the API, CDC and the frontend together: a browser tab of the older release gets `update_required` on a write and sends its queued writes after the reload.

## Run

No script: manual.

## Manual steps

1. Run `pnpm generate`, which writes the drop of `activities.stx`, and append the statement of [data.sql](./data.sql) to that migration.
2. In each product `<name>-schema.ts`, use the create body schema where `<name>Bodies.createItemSchema` stood, and delete `stx` from every body but the update's.
3. In each product `<name>-routes.ts`, write `idsBodySchema()` for `idsWithStxBodySchema()`, and give an unshare route no body.
4. Template schemas an app imports have new names: `attachmentCreateManyBodySchema`, `attachmentUpdateBodySchema`, `bundleCreateBodySchema` (no `Stx` in them).
5. In each create, delete, share, unshare and move operation, delete the `stx` argument and the `stx` an insert set: Drizzle fills `{ "fieldTimestamps": {} }`, and an insert in raw SQL sets that value itself.
6. Call `deleteProductsOp`, `tombstoneProducts`, `moveProductOp`, `unshareProductOp(ctx, type, id)`, `writeServerUpdate(txCtx, target, ops, columns?)` and `resolveServerFieldOps(row, ops)` without an `stx`.
7. In product mocks, delete `mockStx()` and `formatHlc(...)`: an update body mock takes `stx: mockStxBase()` from `#/schemas/sync-transaction-mocks`.
8. Not caught by the compiler. SQL that writes `stx` itself stores `{ "fieldTimestamps": { "<field>": <epoch ms> } }` with `greatest(<now in ms>, <stored time> + 1)` for each field (raak: `task/helpers/server-batch-write.ts`).
9. In each product `query.ts`, delete `stx` from create and delete variables, delete `createStxForCreate()` and `createStxForDelete()`, and keep `createStxForUpdate(fields)` on updates.
10. Delete a `.omit({ stx: true })` on a create body: Zod throws at module load for a key the schema lacks.
11. Write `registerVariablesUpgrade(key, upgrade)` for `registerVariablesVersion(key, version, upgrade)`: the upgrade runs on every restored mutation of the key and tests the shape itself.
12. Write `writeReturnedRow(row)` or `writeReturnedRow(row, { skipKeys })`: `mutatedKeys`, `derivedKeys` and `shareFieldKeys` are gone.
13. Write `keys.list.all(organizationId)` for `canonicalListKey(...)`, and delete `spanningList` and the second argument of `writeRows`.
14. Write `readWholeList(fetchPage)` for `fetchAllPages(fetchPage, pageSize)`, read `.results` of its result, and import `PageRequest` from `~/query/lists/read-whole-list`.
15. An export that reads many pages wraps its page fetch in `fetchWithinRateLimit`: `readWholeList` fails on a rate-limited page.
16. Delete an app test of the `propagation` field of a change frame or of the catchup response (raak: `label-stream.test.ts`).
17. Not caught by the compiler. A reader of the metric `cdc.replication.status` expects 0 for stopped and 1 for active (tracy: `metric-catalog.ts`).

## Verify

```sh
pnpm generate
pnpm check
pnpm test:registry
```

After the migration, both counts are zero for each product table:

```sql
SELECT count(*) FILTER (WHERE stx ? 'mutationId' OR stx ? 'sourceId'),
       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM jsonb_each(stx -> 'fieldTimestamps') f WHERE jsonb_typeof(f.value) <> 'number'))
FROM "<product table>";
```

By hand: queue an update offline on the older release, deploy, reload the page and go online. The update is sent once and the row holds the edit.
