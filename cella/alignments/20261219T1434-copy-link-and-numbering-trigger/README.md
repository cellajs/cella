---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: homeChannelOf, productShareLink, taskPageLink, issueLink, ProductCopyLinkItem
generate: true
---
<!-- review:unreviewed -->

# The copy controls take one link function, and the numbering trigger follows the config

Run `pnpm generate`: the side effects drop the number trigger of every product table without numbers, and `assign_product_number()` is valid SQL for `numberedProducts: {}`. Where the app copies a row's link, pass `productLink(type, row)` from `~/modules/entities/product-link` and delete the app's own link builder. An import of `homeChannelOf` takes `productLocationOf`.

## What & why

`assign_product_number()` was a syntax error without a numbered type, and a type that left `numberedProducts` kept its trigger, which then refused every write of its table. `productLink(type, row)` gives a row's short link, or its page's address until the server answers its link code. The attachments table and viewer copy it, and a table's `EllipsisOption` takes `copy`. The attachments table shows its row menu at every width: a wide screen had no control that opens the share dialog. `ellipsisColumn` takes the options alone. The notification fan-out takes a row's home from `productLocationOf`: `homeChannelOf` is deleted.

## Blast radius

Every app: one generate, no schema or wire change, no `clientCacheVersion` bump. An app with a link builder of its own can delete it: raak `taskPageLink`, tracy `issueLink`, projectcampus `ProductCopyLinkItem` with its `/i/` and `/m/` links.

## Run

No script: manual.

## Manual steps

1. Not caught by the compiler. Run `pnpm generate`, with no hints. It rewrites `backend/drizzle/side-effects.sql` alone: a `DROP TRIGGER IF EXISTS <table>_number_trigger` for each product table without numbers, and a refusal branch in `assign_product_number()`. No hand-written SQL.
2. Not caught by the compiler. Where the app copies a row's link (the `link` of a `ProductRef`, a menu row), pass `productLink(type, row)` and delete the app's builder. It does what step 6 of [link-codes-and-numbering](../20261218T1404-link-codes-and-numbering/README.md) asked the app to write. Whether a draft gets a copy control stays the app's choice.
3. Not caught by the compiler. A menu row that copies a link is `DropdownCopyItem`, and in a table's row menu an `EllipsisOption` with `copy: (row) => productLink(type, row)`.
4. Not caught by the compiler. projectcampus: the routes behind `/i/<tenantId>/<id>` and `/m/<tenantId>/<id>` go with the links that named them, since a short link opens the same rows.
5. Caught by the compiler. A call of `ellipsisColumn` with a breakpoint as its second argument drops it: the row menu shows at every width.
6. Caught by the compiler. An import of `homeChannelOf` (`#/db/utils/home-channel`) takes `productLocationOf(type, row)` from `shared/product-location`, which gives the same `channelId` and `channelType` for a row with its `id` and `tenantId`.

## Verify

```sh
pnpm generate   # a second run reports the side effects unchanged
pnpm check
```

Copy a published row's link in the app: the clipboard holds `<frontendUrl>/<linkCode>`, with `/<letter><number>` behind it for a numbered row.
