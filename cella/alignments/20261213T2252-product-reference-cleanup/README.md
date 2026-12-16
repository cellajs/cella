---
breaking: true
clientCacheBump: false
caughtBy: compiler
generate: true
grep: placeCtx, deleteReplacedImages, findNamedImageKeys, publicKeyOf, getOrganizationPublishedCount, findLiveAttachmentsIn, readableAttachmentIds
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, f7446bed) -->

# Product modules lose copied lines: shared replay, list total and home checks, and one index per table

`deleteReplacedImages` and `findNamedImageKeys` move to `#/modules/entities`, `publicKeyOf` to `#/lib/object-storage`,
and `getOrganizationPublishedCount` gives way to `productListTotal`. `productIndexes` no longer builds
`<table>_organization_id_index`, which `pnpm generate` drops from every product table. A product create can call
`splitReplayedItems`, `answerCreate` and `refineHomeIds` where it spelled them out.

## What & why

The attachment module is the pattern each product module copies. Lines every copy repeated are now functions:
`splitReplayedItems` and `answerCreate` (`#/utils/idempotency`), `refineHomeIds` (`#/permissions/product-home`) and
`productListTotal` (`#/modules/entities/entities-queries`). `tenantWrite` hands its callback the request's own
variables, so a hand-built `placeCtx` is not needed. Image helpers three modules shared left the attachment module. The
organization index repeated the first column of `<table>_organization_id_seq_index`.

## Blast radius

Every app with a product module: moved imports and a migration that drops one index per product table. No API or
`clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. Caught by the compiler. Import `deleteReplacedImages` from `#/modules/entities/operations/delete-replaced-images`, `findNamedImageKeys` from `#/modules/entities/entities-queries` and `publicKeyOf` from `#/lib/object-storage`.
2. Caught by the compiler. A list that called `getOrganizationPublishedCount` for its total calls `productListTotal(ctx, '<type>', { unfiltered, countQuery })`, as `findAttachmentsPage` does.
3. Run `pnpm generate`: it drops `<table>_organization_id_index` from each product table that spreads `productIndexes`, and `attachments_group_id_index`.
4. Where it serves the app: in each product create, delete `const placeCtx = …` and pass `txCtx` to `resolveRowHome`.
5. Where it serves the app: a product create replaces its replay split and its read after the insert with `splitReplayedItems` and `answerCreate`, as `create-attachments.ts` does, and its body's home check with `.superRefine(refineHomeIds('<type>'))`.
6. Where it serves the app: drop a `requireBlockFields` call from a create whose items hold no block field.

## Verify

```sh
pnpm generate   # a second run reports no changes
pnpm check
pnpm test:registry
```
