---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: exactTotal, countQuery, resource_count_found, totalSize
---
<!-- review:unreviewed -->

# A list counts to 10,000, and a longer list reports `totalCapped`

An app replaces `exactTotal(countQuery)` in its own list queries with `cappedTotal(db, rows)`, passes `rows` in place of `countQuery` to `productListTotal`, and checks each own reader of `totalSize` that shows or computes with the number: above 10,000 rows it is a lower bound, marked by `totalCapped: true` on the page.

## What & why

A count of a whole long list took 150 to 180 ms for 700,000 rows; with the limit it takes 6 to 8 ms.

- `cappedTotal(db, rows)` counts `rows` to `totalCap + 1` (`list-total.ts`); `exactTotal` is deleted. `productListTotal` keeps the organization's counter for an unfiltered list.
- `SliceRows.total` is a `ListTotal`: a number, or `{ atLeast }` where the count stopped. `readListPage` turns it into `totalSize` and `totalCapped`.
- Locale keys `resource_total`, `resource_total_found`, `show_all_resource` and `show_more` use `{{count, total}}`: "4,000+" from 1,000.

## Blast radius

Every app with a list query of its own, and every own reader that shows `totalSize` as an exact number or subtracts from it. The response gains one optional field. No `clientCacheVersion` bump and no database change.

## Run

No script: manual.

## Manual steps

1. Caught by the compiler. `exactTotal(db.select({ total: count() }).from(table).where(where))` becomes `cappedTotal(db, db.select({ id: table.id }).from(table).where(where))`: the same joins and conditions, one selected column, no `count()`.
2. Caught by the compiler. `productListTotal(ctx, type, { unfiltered, countQuery })` takes `rows` in place of `countQuery`: the same id-only query.
3. Caught by the compiler. An operation that computes with a slice's `total` handles `{ atLeast }`; one that passes `total` on needs no change.
4. Not caught by the compiler. A reader that shows "N of M" or a page count from `totalSize` reads `totalCapped` and shows the number as a lower bound, or counts for itself where the exact number matters.
5. Not caught by the compiler. Own text that shows a list total uses `countText` or a key with `{{count, total}}`; `c:resource_count_found` is now `c:resource_total_found` (`pnpm cella i18n rename c:resource_count_found c:resource_total_found` for an own use or another language).

## Verify

```sh
pnpm cella i18n
pnpm check
pnpm test
```
