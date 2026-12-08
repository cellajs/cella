---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: attachmentShareLink
---

# A numbered product's ref and share link come from the template

`attachmentShareLink` is gone: `productShareLink(type, row)` in `~/utils/share-link` builds the link of any numbered
product. `productRef` and `productRefNumber` in `shared/numbered-products` print and read `A7`, and `ProductRef` is the
button that shows the ref and copies the link.

## What & why

An app with a numbered product of its own wrote the ref's text, the search term that names it and its copy button
again, beside the attachment's link helper. The letter comes from `numberedProducts` and the link's code from the row's
home channel in the cache. `ProductRef` marks its element `data-product-ref`, and a search term `a7` or `#7` marks it as
a match.

## Blast radius

Frontend and shared. The compiler names an import of `attachmentShareLink`. An app without a numbered product of its
own has nothing else to do. No database, lens or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. `attachmentShareLink(attachment)` becomes `productShareLink('attachment', attachment)`.
2. A ref the app prints itself goes through `productRef`, and a search term that names one through `productRefNumber`.
3. A copy button of the app's own for a ref becomes `<ProductRef type number link />`.
4. An element of the app's own marked `data-product-ref` takes the template's styles once `product-ref.css` loads: move it to `ProductRef` or rename its attribute.

## Verify

```sh
pnpm check
```
