---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: acceptedFieldNames, recordYjsOutsideWrite
---
<!-- review:unreviewed -->

# Mutation handlers get the write's transaction, and an update hands no field list

An `onMutation` handler of any event but `organization.created` gets a `DbContext`: it reads the writer from the row
(`createdBy`, `updatedBy`), not from `ctx.var.actor`. `MutationRows` loses `changedFields`, and a `RowWriter` returns
the written row or null (`RowWrite` is gone). An app write that skipped the bus for want of an actor dispatches its
event, and its hand-made copy of a handler goes.

## What & why

Handlers took the request's `ActorContext`, so the retention job's channel removal, the quiet-tenant delete and the
bundle settle callback skipped the bus. They dispatch now, inside their write's transaction. Each event hands the rows
its verb implies, all required: `after` for a create, `before` and `after` for an update, `before` for a delete. The yjs
module finds a description change by comparing `before[i].description` with `after[i].description`.

## Blast radius

Every app with its own `onMutation` handler, product update operation or row writer. raak's label handlers read
`ctx.var.actor`; raak, projectcampus and tracy pass `changedFields`. A handler now also runs from a job, on the
maintenance connection that bypasses RLS. No database, wire or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. In a handler that reads `ctx.var.actor`, take the writer from the handed row (`updatedBy`, `createdBy`); a null writer is the server. A handler that reads `ctx.var.organization` loads it by the row's `organizationId`.
2. A handler runs from a job too: let it touch only the rows whose ids the event hands it, or rows of their `tenantId`.
3. Remove `changedFields` from each `dispatchMutation` call and each row writer: a `RowWriter` returns the written row, or null when it accepted no field (`RowWrite<M>` becomes `M | null`).
4. Pass each `.updated` dispatch the `before` rows read `forUpdate` in the same transaction, index-aligned with `after`, and drop `= []` defaults in handlers.
5. Dispatch the event from each app write that skipped the bus for want of an actor, then delete what stood in for its handlers: a direct `recordYjsOutsideWrite` call, or a retention step in `retention-steps.app.ts` that repeats a `.deleted` handler in SQL.

## Verify

```sh
pnpm check
pnpm --filter backend exec vitest run tests/product-batch-parts tests/yjs-outside-write tests/security/demo-tenant
```
