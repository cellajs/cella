---
breaking: true
clientCacheBump: false
caughtBy: compiler
---
<!-- review:unreviewed -->

# A repeated delete is known by its rows

`splitDeleteByPermission` takes no `stx` and no options, and always locks the rows it decides on. Each delete operation calls it inside its `tenantWrite`: `splitDeleteByPermission(txCtx, table, entityType, ids)`.

## What & why

A delete sent again was matched by its mutation id, so the id had to reach the helper and a second device's delete of the same row was refused. The helper now asks whether the caller deleted the row or could read it. A deleted row that is neither stays refused, so an answer never tells that a hidden row existed. A split that did not lock could decide on a row that changed before the tombstone.

## Blast radius

Apps with a delete operation of their own that calls the helper. `tombstoneProducts` keeps its `stx`. No wire shape or database change.

## Run

No script: manual.

## Manual steps

1. Drop the `stx` argument and the `{ forUpdate }` options from each call of `splitDeleteByPermission`, and an import or parameter nothing else reads.
2. The call runs inside the delete's `tenantWrite`, a test's call too: outside a transaction it now throws.
3. In a test that resends a delete as another reader of the row, expect the id among the deleted ones, not in `refusedIds`.

## Verify

```sh
grep -rn -B8 -A3 "splitDeleteByPermission(" backend --include=*.ts --exclude-dir=node_modules   # no stx or options, inside a tenantWrite
pnpm check
```
