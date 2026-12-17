---
breaking: true
clientCacheBump: false
caughtBy: compiler
---
<!-- review:unreviewed -->

# A repeated delete is known by its rows

`splitDeleteByPermission` takes no `stx`. Remove the argument from each delete operation that calls it: `splitDeleteByPermission(ctx, table, entityType, ids, { forUpdate })`.

## What & why

A delete sent again was matched by its mutation id, so the id had to reach the helper and a second device's delete of the same row was refused. The helper now asks whether the caller deleted the row or could read it. A deleted row that is neither stays refused, so an answer never tells that a hidden row existed.

## Blast radius

Apps with a delete operation of their own that calls the helper. `tombstoneProducts` keeps its `stx`. No wire shape or database change.

## Run

No script: manual.

## Manual steps

1. Drop the `stx` argument from each call of `splitDeleteByPermission`, and an import or parameter nothing else reads.
2. In a test that resends a delete as another reader of the row, expect the id among the deleted ones, not in `refusedIds`.

## Verify

```sh
grep -rn -A3 "splitDeleteByPermission(" backend/src   # no stx argument
pnpm check
```
