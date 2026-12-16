---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: productUpdateVariables, reportReplacedFields, isOverwrittenInFold
---
<!-- review:unreviewed -->

# A replaced offline edit is reported where updates are sent

`sendQueuedUpdates` tells a person that a newer edit replaced one they made offline. The query client no longer does. An update mutation whose `mutationFn` calls its request function directly has to send through `sendQueuedUpdates`, or it loses that toast.

## What & why

The `onSuccess` of the `MutationCache` in `query-client.ts` judged every update by its own variables, which a folded request never sent. `sendQueuedUpdates` now passes each sent item and its answered row to `reportReplacedFields`. An edit whose later fold partner the server refused is reported too, which it was not before. `isOverwrittenInFold` is gone.

## Blast radius

Apps with a product update that uses neither `productUpdateOptions` nor `sendQueuedUpdates`. An update through either one needs nothing. No wire, database or cache shape changed.

## Run

No script: manual.

## Manual steps

1. For each `productUpdateVariables` call, open the options of its mutation. Where `mutationFn` is the request function itself (`mutationFn: updateThingMutationFn`), write `mutationFn: (variables, context) => sendQueuedUpdates(variables, context, { single: updateThingMutationFn })`, from `~/query/writes/batched-update`. Without `many`, each row still goes in a request of its own, and one row's offline edits go as one.
2. Remove an own call of `reportReplacedFields` that passes a mutation: it takes the sent update and the answered row.

## Verify

```sh
grep -rnE "mutationFn: update\w+MutationFn" frontend/src/modules   # 0 product updates
pnpm check
```

By hand, for a mutation changed in step 1: edit a field offline, change the same field in another browser afterwards, then reconnect the first. It shows the other value and one toast, "Edits you made offline were replaced by newer edits made elsewhere."
