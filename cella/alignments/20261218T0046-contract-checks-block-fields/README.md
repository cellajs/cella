---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: requireBlockFields
---
<!-- review:unreviewed -->

# The product contract checks block fields itself

`normalizeCreateItems` and `resolveFieldOps` of a product contract refuse a block field that references media outside the request's organization. Remove the `requireBlockFields` call from each create and update operation that also calls one of them.

## What & why

Every create and update had to call `<name>Contract.requireBlockFields` before it normalized or resolved, a step nothing checked. The contract knows the `blockFields` and the request's organization, so the two functions an operation already calls now run the check first. `requireBlockFields` stays on the contract for a block document the server builds itself, which passes through neither function.

## Blast radius

Backend product modules with `blockFields`. An operation that checked only some rows, or only after resolving, now has every sent block field checked: a request it accepted before may answer 400. Both functions need the tenant and organization guards on the route when the product has block fields.

## Run

No script: manual.

## Manual steps

1. In each create operation that calls `normalizeCreateItems`, remove the `requireBlockFields` call on the items.
2. In each update operation that calls `<name>Contract.resolveFieldOps`, remove the `requireBlockFields` call on the ops.
3. Keep the call where the operation builds the block document itself, such as one that merges several rows into a new description.
4. A condition around a removed call, such as a check for one kind of row alone, goes with it: every sent block field is checked.

## Verify

```sh
grep -rn "requireBlockFields" backend/src --include=*.ts   # only operations that build a block document themselves
pnpm --filter backend test -- block-media-refs   # an update whose description names another organization's media answers 400
# An app product with a block field in its create item: a create with such a description answers 400 too
pnpm check
```
