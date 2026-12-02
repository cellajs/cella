---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: registerEntityQueryKeys, getEntityListFetch, exactTotal, exactTotalSchema
---

# A range read answers unstamped rows, and an export needs no list fetch

Delete the fourth argument of each `registerEntityQueryKeys` call (the plain list fetch) and the `exactTotal` param of
the app's own list routes: `exactTotalSchema` and `getEntityListFetch` are gone. A range fetch that builds its `query`
field by field passes `afterId` too.

## What & why

A row the change stream has not stamped holds `seq` 0, and no range read answered it. `productListQuerySchema` now takes
`afterId`: a range read starts after that row in (seq, id) order, and from `afterSeq` 0 with the nil uuid it answers
the unstamped rows first. `seqRangeRead` applies it. `readAllRows` reads one such pass, so the export's list read, its
exact total and the list fetch registry go.

## Blast radius

Apps whose product modules register a list fetch or whose list routes take `exactTotal`: typecheck flags both. An app
that has not run `20261202T0852-export-list-reads` yet skips its step 1. A range
fetch that does not spread `query` reads no unstamped row in an export, which nothing flags. The SDK gains `afterId`;
a client that never sends it reads as before. No database change, no lens.

## Run

No script: manual.

## Manual steps

1. Each `registerEntityQueryKeys` call with four arguments: delete the fourth.
2. Each list query schema with `exactTotal: exactTotalSchema`: delete the param and the `exactTotal` option its `find…Paginated` query takes; an org-wide read without search reports the counter again.
3. Each range fetch (third argument): spread the whole `query` it gets into the list request, as `attachment/query.ts` does.

## Verify

```sh
pnpm check
pnpm unused
```

Then insert a product row with `seq` 0 (or seed with CDC stopped) and export its organization at the Data level:
`data/<type>.jsonl` holds the row.
