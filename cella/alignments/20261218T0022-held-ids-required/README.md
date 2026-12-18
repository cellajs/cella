---
breaking: true
clientCacheBump: false
caughtBy: compiler
---
<!-- review:unreviewed -->

# A filter of embedded ids names what the host holds

`filterExistingProductIds` always takes `held`: the ids the stored host row holds. An update passes the stored array, a create passes `[]`.

## What & why

Without `held`, the helper checks every id against what the writer may read. A writer who may write the host but not read some of its embedded rows then empties those ids from the host's list. Retention later removes the rows nothing names. The parameter is now required: each call says which ids the host already holds.

## Blast radius

Apps with an operation of their own that calls `filterExistingProductIds`, such as one that derives ids from a description. No wire shape or database change.

## Run

No script: manual.

## Manual steps

1. In an update, pass the stored row's array: `held: entity.<hostColumn>`.
2. In a create, pass `held: []`.

## Verify

```sh
grep -rn -A2 "filterExistingProductIds(" backend --include=*.ts --exclude-dir=node_modules   # each call passes held
pnpm check
```
