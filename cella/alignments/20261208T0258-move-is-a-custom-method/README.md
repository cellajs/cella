---
breaking: true
clientCacheBump: false
caughtBy: tests
grep: resolvePlacement, canCreateEntity, updateOps, updateBody, projectId
---

# A move is a ~move custom method, placed and checked as a create

`evolutionContract.product` refuses at load an ancestor id column of the type (`organizationId` and each level of `hierarchy.getOrderedAncestors`, such as `projectId`) in `updateOps`, and `evolutionContract.channel` one in `updateBody`. `resolvePlacement(ctx, type, input, row, options)` takes the row as the insert writes it and runs `canCreateEntity` on it as placed, so a create operation drops its own call. A row that changes channel takes a `/{<name>Id}/~move` route whose operation calls `moveProductOp(ctx, type, id, { <home>Id, stx }, moveValues)`.

## What & why

An update wrote any `updateOps` key, and its check ran where the row was: a move was safe only where the writer remembered the destination's create check, as raak's task update does by hand. The generic update can no longer name a row's place, and the one placement decision carries the create check for a create and a move alike.

## Blast radius

Every app create operation (the compiler flags each `resolvePlacement` call) and an app whose contract names an ancestor column: raak's task. projectcampus names none. No database change, lens or cache bump; the template ships no `~move` route.

## Run

No script: manual.

## Manual steps

1. In each create operation, pass the row's values to `resolvePlacement(placeCtx, '<name>', item, values)`, spread its `columns` into the insert and delete the `canCreateEntity(ctx, buildSubjectFromEntity('<name>', row))` after it; a bound row passes its host as `{ host }`.
2. raak: take `projectId` out of `taskContract.updateOps` in `backend/src/modules/task/task-schema.ts`.
3. raak: add `POST /tasks/{taskId}/~move` with a body of `placementFieldsSchema('task')`, an optional `primaryLabelId` and `stx`; its operation calls `moveProductOp(ctx, 'task', taskId, body, moveValues)`.
4. raak: move the primary label pick and the `assignedTo` and `labels` rewrite of `operations/update-task.ts:55-98` into that `moveValues`, and delete `isProjectMove` with its `resolvePlacement` and `canCreateEntity` calls from `writeTaskUpdate`.
5. raak: `frontend/src/modules/task/query.ts:234` moves a task through a new move mutation under its own key, with the optimistic list swap that branch does today.
6. raak: register version 2 on the task update key (`registerVariablesVersion`): its upgrade takes `projectId` out of a queued update's `ops`, and drops an update that held only the move.

## Verify

```sh
pnpm check
DATABASE_TEST_PORT=<port> pnpm -C backend exec cross-env TEST_MODE=core vitest run src/permissions/placement-decision.test.ts
```

As a member of P1 and a guest of P2, move a task of P1 to P2: 403 `forbidden`, and the task stays in P1. Move it to a project you are not in: 404 `not_found`, the body of a random id. Move it to a project you are a member of: 200 with the new `projectId`, its labels of P1 gone.
