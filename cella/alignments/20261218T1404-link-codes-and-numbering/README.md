---
breaking: true
clientCacheBump: true
caughtBy: tests
generate: true
grep: productNumberingTable, product_numbering, labelMatchesRow, homeIdSql, linkCode
---
<!-- review:unreviewed -->

# Every product row gets a link code, and numbering reads the highest number

Upgrade `@cellajs/cli` to a release whose `@shareLink` matcher equals `shareLinkPath` before the first deploy, run
`pnpm generate` with `hints.json`, and raise the app's own `clientCacheVersion`. The migration adds `link_code` with the
index `<table>_link_code_unique` to every product table, the app's own included, and drops `product_numbering`. A
label in a share link no longer refuses.

## What & why

Every product row holds `linkCode`, ten characters the database draws on insert. `/{linkCode}` is the row's short
link: `/links/{code}` answers one page for every link code, the app page `/link/{code}` finds the row in the cache or
asks `locateLink`, and the service worker opens that page without a network. A product's number is now the highest
in its home channel plus one, read behind a lock per home: the table `product_numbering` goes.

## Blast radius

Every app: one migration that rewrites each product table once and drops a table, a CLI upgrade before the first
deploy, and `clientCacheVersion` rises. A number freed by a move or a purged tombstone is given out again. No lens.

## Run

No script: manual.

## Manual steps

1. Outside the repo, before the first deploy. Install `@cellajs/cli` 0.20.1 or later, which this upgrade asks for in `package.json`: its `@shareLink` matcher in the deploy engine's Caddyfile equals `shareLinkPath` (`shared/src/share-link.ts`), which now takes a code of 10 or 12 characters. Until then `cella/tests/proxy-contract.test.ts` fails, and in production a short link reaches the app's `index.html`, which opens nothing in a browser without the app's service worker. The Vite dev proxy and the service worker read the constants and need nothing.
2. Caught at migrate. Run `pnpm generate --hints "$(cat cella/alignments/20261218T1404-link-codes-and-numbering/hints.json)"`, with one more create hint of the same shape for each product table of the app where the same migration drops a column. It writes `DROP TABLE "product_numbering"`, and for every table that spreads `productColumns()` and `productIndexes()` the column `link_code` and the index `<table>_link_code_unique`. No statement is added by hand: the column's default draws a code for each existing row as the column is added, and the side effects rewrite `assign_product_number()` and number from the rows.
3. Not caught by the compiler. The side-effect migration adds `find_linked_row(code)`, executable by the runtime role alone: a provider whose runtime login is not `runtime_role` grants it there, as it did for `find_shared_row`.
4. Caught by the compiler. A row the app builds by hand for the cache or a story takes `linkCode: ''`, which means no code yet, as `number: 0` means no number. `mockProductColumns` and the optimistic create (`create-optimistic.ts`) fill the field themselves. A create or update body never names `linkCode`.
5. Not caught by the compiler. An insert the app builds from another row or from a mock (a duplicate, a convert, a seed) leaves `linkCode` out, and the new row draws its own. The insert type takes the field as optional: a plain insert of a copied code answers 409 `resource_already_exists`, and one with `onConflictDoNothing()` skips the row without an error.
6. Not caught by the compiler. Where the app copies a row's link, build the short link with `productShareLink(row.linkCode, type, row.number)` (`shared/product-share-link`) for a row whose `linkCode` is not empty, and keep the app's page URL for a row without one. Keep the path `/link` free: a short link sends a browser on to `/link/{code}` (`linkPagePath`). A browser the previous release's service worker still controls shows the app's error page for a short link until it takes this release.
7. Not caught by the compiler. A test of the app that expects a 404 for a share link with another row's label now gets the row: the label names the row for a person, and `/links/{code}/{label}` answers as `/links/{code}` does. `labelMatchesRow` is gone.
8. Caught by the compiler for typed reads; raw SQL only by the `grep` list. Delete every reader of `productNumberingTable` (`#/modules/numbering/numbering-db`) and of the table `product_numbering`. For a product, `hierarchy.homeIdSql` now answers the `COALESCE` of its `possibleHomeChannels`, and the plain column where that is one channel; `homeNumberIndex` indexes the same expression, and SQL of the app that compares against that index writes it too. For a channel type it answers as before. A numbered product whose parent may be null under an ancestor below the organization that is never null gets its `<table>_home_number_unique` rebuilt on the shorter expression by the same `pnpm generate`.
9. Not caught by the compiler. Where the app sets its own `clientCacheVersion`, raise it: every product row gains `linkCode` on the wire.

## Verify

```sh
pnpm generate --hints "$(cat cella/alignments/20261218T1404-link-codes-and-numbering/hints.json)"
pnpm --filter backend migrate
# Answers null: the counter table is gone.
psql "$DATABASE_ADMIN_URL" -c "SELECT to_regclass('product_numbering')"
# Answers no row for each product table: every existing row drew a code of its own.
psql "$DATABASE_ADMIN_URL" -c "SELECT link_code FROM attachments GROUP BY 1 HAVING count(*) > 1 OR link_code !~ '^[0-9][a-z0-9]{9}$'"
# Answers 200 with the same page for a code no row holds; the app page then shows the not-found error.
curl -s -o /dev/null -w '%{http_code}\n' "$API_URL/links/4k2v9q7m1x"
pnpm --filter backend exec cross-env TEST_SUITE=core vitest run tests/security/share-links.test.ts tests/attachment-numbers.test.ts
pnpm --filter backend exec cross-env TEST_SUITE=full vitest run tests/integration/schema-verification.test.ts
pnpm --filter ./cella test
pnpm check
```
