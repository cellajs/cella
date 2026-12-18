---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: "scope: { id:, putBackRow, putBackDeletedRows, spanningList, previousLists"
---
<!-- review:unreviewed -->

# One write queue, and a refusal fetches

Every sync write of a browser tab goes in one queue, `syncWriteScope`, whatever its product type. A refused update or delete no longer puts a kept copy back: its rows are fetched again.

## What & why

Each type had a queue of its own, so a task that names a new label could reach the server before the label. One queue sends writes in the order they were made. A copy kept from before an edit could also be older than the server's row, and was fetched again anyway.

`putBackRow`, `putBackDeletedRows` and the delete's `spanningList` are gone, and `patchRow` returns nothing. `invalidateIfLastMutation` now waits for the last pending write of the type and refetches then.

The sign-out page waits a moment for queued writes and uploads, and asks with a count, no list. `watchLocalUserDb` moved to `~/query/local-user-db`.

## Blast radius

Apps with mutation options of their own for a product. The compiler finds the removed functions, not a `scope` literal: a type left on its own scope is sent out of order with the others. No wire shape or database change. Writes queued before the upgrade keep their old scope for one replay.

## Run

No script: manual.

## Manual steps

1. In each product's mutation options, replace `scope: { id: '<type>' }` with `scope: syncWriteScope` from `~/query/writes/mutation-queue`. A scope on a mutation without an `stx` stays.
2. Search each `mutationFn` in that queue for an `await` of another sync write: it would wait for itself. A component may still await one.
3. Where an `onError` put rows back, drop the copy from `onMutate` and the context. In `onSettled`, after an error or `refusedIds`, call `invalidateEmbeddingHosts` and `invalidateIfLastMutation`.
4. A create keeps `removeCreatedRows`.
5. Code that awaited one write before sending the next, to keep their order, can drop the wait.

## Verify

```sh
grep -rnE "scope: \{ id: '" frontend/src --include=query*.ts   # no product type
pnpm check
```

Offline, create a row of one type and use it in another, then go online: both writes succeed, in that order.
