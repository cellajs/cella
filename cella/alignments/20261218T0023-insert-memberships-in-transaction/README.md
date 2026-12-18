---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: insertMemberships
---
<!-- review:unreviewed -->

# Memberships insert inside a transaction

`insertMemberships` throws when its context holds the pool, not a transaction. Each call, in an app's operation, seed or test, runs inside `tenantWrite`, `writeTransaction` or `db.transaction`.

## What & why

`insertMemberships` locks the users' memberships, then checks that each user holds the membership of the channel above. On the pool that lock ends at once. A removal can then commit between the check and the insert, which stores a membership without its parent. It now refuses to run outside a transaction.

## Blast radius

Apps with code of their own that calls `insertMemberships`: an operation, a seed or a test. The compiler sees no change: a call on the pool throws only when it runs. No wire shape or database change.

## Run

No script: manual.

## Manual steps

1. Find each call of `insertMemberships` in the app's own code.
2. In an operation, move the call inside the write's `tenantWrite` or `writeTransaction` and pass its `txCtx`.
3. In a seed or a test, wrap it: `db.transaction((tx) => insertMemberships({ var: { db: tx } }, { items }))`.

## Verify

```sh
grep -rn -B6 "insertMemberships(" backend --include=*.ts --exclude-dir=node_modules   # each call inside a transaction
pnpm seed   # no "insertMemberships: the membership locks need the transaction" error
pnpm test   # the same
```
