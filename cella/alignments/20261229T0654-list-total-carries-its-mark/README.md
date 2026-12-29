---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: totalCapped, cappedTotal
---
<!-- review:unreviewed -->

# A slice's `total` carries the mark of a stopped count, and `productListTotal` is back

An app that changed its own list code for the alignment `20261228T2143-list-totals-count-to-a-limit` before this change deletes `totalCapped` from what its list queries and operations pass on, and gives each unfiltered product list `productListTotal(ctx, type, { unfiltered, rows })` in place of `cappedTotal(db, rows)`.

## What & why

`SliceRows.total` is a `ListTotal`: a number, or `{ atLeast }` where the count stopped. The `totalCapped` field beside it is deleted: a list operation that rebuilt `{ items, total }` dropped it, and a list above 10,000 rows reported 10,000 as exact. `productListTotal` and `getOrganizationPublishedCount` are restored. Without the counter every full page of an unfiltered product list counted its rows, which doubled that list's median time in the bench.

## Blast radius

An app whose own list code follows the first form of `20261228T2143-list-totals-count-to-a-limit`. An app that works both alignments in one upgrade finds these steps done. The response does not change. No `clientCacheVersion` bump and no database change.

## Run

No script: manual.

## Manual steps

1. Caught by the compiler. A query or operation that reads or returns `totalCapped` beside `total` deletes it: `{ items, total }` passes the mark on.
2. Caught by the compiler. An operation that computes with a slice's `total` handles `{ atLeast }`.
3. Not caught by the compiler. A product list that called `productListTotal(ctx, type, { unfiltered, countQuery })` before `20261228T2143` calls `productListTotal(ctx, type, { unfiltered, rows })` with the `rows` it now gives `cappedTotal`, and its operation passes `unfiltered` again.
4. Not caught by the compiler. An own test of such a list expects the organization's counter as the total of a full unfiltered page.

## Verify

```sh
pnpm check
pnpm test
```
