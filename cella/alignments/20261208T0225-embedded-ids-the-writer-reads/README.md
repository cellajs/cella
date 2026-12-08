---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: filterExistingProductIds, normalizeCreateItem, resolveUpdateOps, resolveHome
---

# A host keeps only the embedded ids its writer reads

The product contract filters every host column `appConfig.productEmbeddings` declares: `<name>Contract.normalizeCreateItems(ctx, items)` replaces `normalizeCreateItem(item)`, and `<name>Contract.resolveUpdateOps(txCtx, entity, ops, stx)` is async and takes the context first. An id the writer cannot read is left out of a create's id array, of an update's delta `add` or full array, and under any older name of the column a lens still accepts. A single reference to one is null in a create and leaves an update's ops, which keeps the stored reference; an id the stored row holds stays. `filterExistingProductIds` keeps the ids the writer reads, as `getValidProduct` decides it, own drafts and readable bound rows included. `resolvePlacement` reads the home channel as the caller's actor: a create in a channel the actor cannot read answers 404 `not_found`, as one in a channel that does not exist. The home read leaves out the scope mask of an API key or access token, which the create check holds for the product type: a key scoped to `task:write` alone creates in a project its actor reads.

## What & why

A host stored any id of its organization and answered with that row's fields: a writer saw the name of a label from a project they are not in. Each host operation had to remember to call the filter. The contract knows every host column from the config, and no operation can forget it now. A create answered 403 for a home the caller cannot read and 404 for an unknown one: the status told the two apart.

## Blast radius

Every app product module (the compiler flags each call of the two contract methods) and every host. A host's writer loses unreadable ids without an error, as with a deleted id. No `clientCacheVersion` bump, no lens, no database change.

## Run

No script: manual.

## Manual steps

1. Replace `<name>Contract.normalizeCreateItem(item)` per item with one `await <name>Contract.normalizeCreateItems(ctx, items)` per batch; a single create passes `[item]`.
2. Make `<name>Contract.resolveUpdateOps(entity, ops, stx)` `await <name>Contract.resolveUpdateOps(txCtx, entity, ops, stx)`.
3. Delete each `filterExistingProductIds` call on ids a create item or update op names in a host column: the contract runs it. Keep the calls on ids an operation derives itself, as from a description, and pass an update's stored ids as `held` (`held: entity.attachments`): the Yjs materializer credits one editor, and without them an id another editor put there, such as their own unpublished upload, leaves the column.
4. Drop a `resolveHome` passed to `resolvePlacement` that reads the channel without a read check: it answers 403 again for an unreadable home. Reading through `getValidChannel(ctx, id, type, 'read')` instead refuses a key scoped to the product type alone with 404.
5. projectcampus: item `labels` never went through the filter: a label of a project the writer is not in was stored and hydrated with its name and color. Steps 1 and 2 filter them; the attachment calls on description-derived ids stay.

## Verify

```sh
pnpm check
DATABASE_TEST_PORT=<port> pnpm -C backend exec cross-env TEST_MODE=core vitest run tests/security/embedded-ids.test.ts
```

As a member of one project, create and update a host row naming a label of another project: the answer and the stored row hold no such id. A create in that project answers the same 404 body as one in a random id.
