---
breaking: true
clientCacheBump: false
caughtBy: nothing
generate: true
grep: afterId, seq === 0, seq = 0, MAX(seq)
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, 1a6d8e51) -->

# A row CDC has not stamped holds a seq of its own below 0, and `afterId` goes

A product row takes a random `seq` below 0 at insert, where it took 0, and a range read pages by `seq` alone: the
query param `afterId` and the member `SeqRange.afterId` are gone. An app runs `pnpm generate`, adds one backfill
statement per product table from `data.sql`, and drops `afterId` from its own range reads.

## What & why

Every unstamped row held `seq` 0, and a read of all rows needed `afterId` to page through them. `productColumns`
now defaults `seq` to `-random(1, 9007199254740990)`. `seqRangeRead` reads `(afterSeq, untilSeq]` alone, `afterSeq`
accepts a value below 0, and `readAllRows` starts at `Number.MIN_SAFE_INTEGER`. A sync read starts at 0 or above and
returns no unstamped row, as before.

## Blast radius

Every app: one migration, no `clientCacheVersion` bump, no lens. Code that passes `afterId` in a typed range fails to
compile. Code that takes `seq` 0 or a falsy `seq` for "not stamped" finds a negative number, which nothing flags.

## Run

No script: manual.

## Manual steps

1. Run `pnpm generate`: it writes one `ALTER TABLE "<table>" ALTER COLUMN "seq" SET DEFAULT -random(1, 9007199254740990);` per product table, with no hints.
2. Append the statements of `data.sql` to that migration, with one more `UPDATE` of the same shape for each product table of the app.
3. Drop `afterId` from each range read the app builds, and start a read of every row at `afterSeq` `Number.MIN_SAFE_INTEGER`; a next chunk starts at the last row's `seq` minus 1.
4. Replace a test of `seq === 0` or `!row.seq` for an unstamped row with `seq <= 0`, and a `MAX(seq)` the app's own SQL takes as a sequence value with `GREATEST(MAX(seq), 0)`.

## Verify

```sh
pnpm generate   # a second run reports no changes
pnpm --filter backend migrate
pnpm check
```

Then `SELECT count(*) FROM <table> WHERE seq = 0` answers 0 for each product table, and an export of an
organization at the Data level holds a row inserted with CDC stopped.
