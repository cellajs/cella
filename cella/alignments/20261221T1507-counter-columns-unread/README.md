---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: channel_counters, product_counters
generate: true
---
<!-- review:unreviewed -->

# The counter tables drop two columns no query read

Run `pnpm generate`: it drops `channel_counters.updated_at` and `product_counters.product_type`. App SQL that writes either table leaves the dropped column out. An import of `zeroChannelCounts` or `jsonbIntRaw` takes `toChannelCounts`.

## What & why

`channel_counters.updated_at` and `product_counters.product_type` had writers and no reader, and both are gone. The channel list and detail read the stored `counts` and shape it in TypeScript with `toChannelCounts` (`#/modules/entities/helpers/channel-counts`), which replaces `zeroChannelCounts` and the SQL of `jsonbIntRaw`. The recount is one statement and returns no key for a count of zero.

## Blast radius

Every app: one generate that drops two columns. No wire or `clientCacheVersion` change. In a deploy, a CDC of the release before fails its flushes once the migration ran, and an API of the release before fails `~mark-seen`. Both are sent again after the restart.

## Run

No script: manual.

## Manual steps

1. Not caught by the compiler. Run `pnpm generate`, with no hints. The migration holds two statements, `ALTER TABLE "channel_counters" DROP COLUMN "updated_at"` and `ALTER TABLE "product_counters" DROP COLUMN "product_type"`. No hand-written SQL.
2. Not caught by the compiler. Raw SQL of the app or a test that inserts into `channel_counters` or `product_counters` leaves `updated_at` or `product_type` out of its column list.
3. Caught by the compiler. A use of `channelCountersTable.updatedAt` or `productCountersTable.productType` goes: join the product's own table for its type.
4. Caught by the compiler. `zeroChannelCounts(channelType)` becomes `toChannelCounts(channelType, {})`, and SQL built with `jsonbIntRaw` reads the `counts` column and takes `counts[key] ?? 0` in TypeScript.
5. Not caught by the compiler. A test of the app that reads `computeChannelCounters` treats a missing key as zero: only `m:c:pending` is present at zero.

## Verify

```sh
pnpm generate   # a second run reports no schema change
pnpm check
pnpm test
```
