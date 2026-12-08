---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: attachmentShareLink
---

# A numbered product's ref comes from the template

`attachmentShareLink` is gone and has no successor: a link under a channel's code went with the codes
([share links replace public](../20261207T2103-share-links-replace-public/README.md)). `productRef` and
`productRefNumber` in `shared/numbered-products` print and read `A7`, and `ProductRef` is the button that shows the ref
and copies the link its caller hands it.

## What & why

An app with a numbered product of its own wrote the ref's text, the search term that names it and its copy button
again. The letter comes from `numberedProducts`. `ProductRef` marks its element `data-product-ref`, and a search term
`a7` or `#7` marks it as a match. The link is the caller's: the row's address in the app, which a member opens. A link
for someone outside comes from the row's share.

## Blast radius

Frontend and shared. The compiler names an import of `attachmentShareLink`. An app without a numbered product of its
own has nothing else to do. No database, lens or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. Delete each call of `attachmentShareLink(attachment)`, or pass the row's address in the app where a member copies a link.
2. A ref the app prints itself goes through `productRef`, and a search term that names one through `productRefNumber`.
3. A copy button of the app's own for a ref becomes `<ProductRef type number link />`, where `link` answers the row's address in the app.
4. An element of the app's own marked `data-product-ref` takes the template's styles once `product-ref.css` loads: move it to `ProductRef` or rename its attribute.

## Verify

```sh
pnpm check
```
