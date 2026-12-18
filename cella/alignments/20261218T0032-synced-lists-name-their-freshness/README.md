---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: syncedListOptions, registerEntityQueryKeys, productTypeOf
---
<!-- review:unreviewed -->

# A synced list names how it stays fresh

`syncedListOptions` takes a second argument: the home of a canonical list, or `{ staleTime }` for any other list. `registerEntityQueryKeys` takes a range fetch with product keys. Only a product's `list` and `detail` keys count as synced rows.

## What & why

A filtered list without `staleTime` went stale by the app default, and nothing said so. The second argument is now required, and `syncedListOptions` sets the time. Product keys registered without a range fetch left the type out of catch-up and exports: the type check now asks for it. `productTypeOf` answers a product only for a `list` or `detail` key. A count or a stats read under a product's name is then an ordinary query, which refetches on reconnect.

## Blast radius

Apps with product modules. A read keyed `[<product>, <other>, …]` that held synced rows loses the sync rules: key it under `list`. No wire shape or database change.

## Run

No script: manual.

## Manual steps

1. In each `syncedListOptions` call the type check names, move `staleTime` out of the options into the second argument: `{ staleTime: syncStaleTime }`, or the list's own time.
2. A canonical list keeps its home as the second argument and sets no `staleTime`.
3. Pass a range fetch to each `registerEntityQueryKeys` call with keys from `createProductKeys`, in tests too.
4. Read each query key that starts with a product type and has another second item than `list` or `detail`: it is now an ordinary query. Remove a workaround that kept it off the sync rules.

## Verify

```sh
grep -rn "staleTime" frontend/src/modules/*/query.ts   # none inside a syncedListOptions call's options
pnpm check
```
