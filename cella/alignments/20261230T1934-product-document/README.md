---
breaking: false
clientCacheBump: false
grep: productCardClass, productCardEditingClass, productMetaClusterClass, productMetaRowClass, productEditorClass, productStaticClass, productHeadingLevels, ProductOptionsButton, resolvePlacementHome, deriveProductDocumentFields, productDocumentDerivedFields, seedTitle
---
<!-- review:unreviewed -->

# The template holds the product document card set

An app that keeps its own copy of the product document files (`product-document`, `product-static-document`, `product-update-form`, `product-card-store`, `product-card-parts`, `product-placement`, `title-document-form`, `document-clamp`, `document-height`) deletes them and imports the set from `~/modules/common/product-document/`, with the renames below.

## What & why

Two apps held the same 19 files for a product whose description is a title document that edits in place in its card. The set is now in `~/modules/common/product-document/`, with the clamp in `common/blocknote/`, the placement helpers in `~/modules/entities/product-placement` and `OptionsButton` in `common/dropdowner/`. `DocumentProduct` is a structural row type, the `seedTitle` prop is gone, and components replace the exported class constants.

## Blast radius

Not breaking: an app without a copy has nothing to do. An app with a copy keeps working until it deletes it. No API, cache or database change. The locale keys `edited` and `title_too_long.text` are in `common.json`.

## Run

No script: manual.

## Manual steps

1. Delete the app's copies of the files in the summary, with `product-author`, `product-edited`, `product-editor-media`, `product-document-handles`, `product-document-style`, `product-document.css` and their tests. A copy at a path the template now uses (`common/blocknote/helpers/document-height.ts`) takes the template's file.
2. Import `ProductDocument`, `ProductStaticDocument`, `productDocumentOf`, `DocumentProduct`, `useProductCardStore`, `editProductDocument`, `warmProductDocument`, `ProductAuthor`, `ProductEditedMark` and `productEditorMedia` from their files in `~/modules/common/product-document/`.
3. `seedTitle` is gone from `ProductDocument`, `ProductStaticDocument` and `productDocumentOf`: a row with an empty description shows its `name`.
4. `productCardClass` and `productCardEditingClass` are `<ProductCard editing={...}>`; the app's own classes go in its `className`.
5. `productMetaClusterClass` and `productMetaRowClass` are `<ProductCardMeta badges={...}>`, with the muted row as its children.
6. `ProductOptionsButton` is `OptionsButton` from `~/modules/common/dropdowner/options-button`; a card passes `className="-mr-2"`.
7. `productEditorClass` and `productHeadingLevels` in a create form are `<TitleDocumentFormField>`, which takes `media` from `productEditorMedia`; a seed is `titleDocument(productTitleLevel)`.
8. `titleDocumentSchema` and `titleDocumentColumns` (was `productDocumentDerivedFields` with `deriveProductDocumentFields`) are in `~/modules/common/blocknote/helpers/title-document`. The alignment `20261230T2002-title-document-helpers` lists what replaced `titleDocumentFields`, `isSeedDocument` and `promoteTitle`.
9. `resolveProductHome`, `channelPlacement`, `homePlacement`, `ProductPlacement` and `ProductHome` are in `~/modules/entities/product-placement`; `resolvePlacementHome` is `resolveProductHome`, which takes a row or a placement.
10. `DocumentClamp` is in `~/modules/common/blocknote/document-clamp` and `estimateDocumentHeight` in `~/modules/common/blocknote/helpers/document-height`.
11. State the app added to its card store (an open thread per card) moves to a store of the module that reads it.
12. Delete `edited` and `title_too_long.text` from `common.app.json`.

## Verify

```sh
pnpm check
```
