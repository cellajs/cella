---
breaking: true
clientCacheBump: true
caughtBy: compiler
grep: getChannelCountsSelect, getChannelCounts, memberCountsSelect, lastPostedAtOrder, memberStatReads, deliverableActivityAsSeenBy, readsEveryDeliverableAt
---

# A count is served only for a type the reader reads whole under that channel

Channel counts come from `readChannelCounts(ctx, channelType, rows)` in `backend/src/modules/entities/entities-queries.ts`. Through `countsAsSeenBy` it drops each `entities`, `entitiesSelf` and `activity` key of a type the caller does not read whole under the channel (`readsWholeSubtree` in `backend/src/permissions/reads-whole-subtree.ts`), and `membership` unless the caller reads the channel's people. `getChannelCountsSelect` and `getChannelCounts` are gone. A members list's product stats count the rows the caller may list: `memberCountsSelect` and `lastPostedAtOrder` take the list predicates of `memberStatReads(ctx)`.

## What & why

Counts gave every descendant type's total and newest stamps to anyone who read the channel: template members saw the bundle totals, raak organization members the task counts of projects they cannot open. A counter takes no row filter, so a count now goes only to a reader of every row it counts. Every channel count key, `membership` included, is optional on the wire. A member stat is counted per request, so it takes the list's own filter and keeps its keys: a partial reader gets the number of the member's rows it can list. Only a member's count of channels per type is left out, for a caller who does not read every such channel and all the people below the viewed one.

## Blast radius

Every app with a channel module of its own: a list that joins `getChannelCountsSelect`, a response that calls `getChannelCounts` and a frontend read of `counts.membership` fail the typecheck. Bumps `clientCacheVersion`; no lens, no database change. Roles with `own`, home-only or scoped reads lose those totals, and see member stats of the rows they read alone.

## Run

No script: manual.

## Manual steps

1. In each channel list query, drop `includeCounts`, the `getChannelCountsSelect` field and the `channelCountersTable` join. In its operation, after the page, read `readChannelCounts(ctx, '<type>', rows)` and set `included.counts` to the entry of each row's id. raak: workspaces and projects. projectcampus: courses, course sections and projects.
2. In each `to-<type>-response.ts`, replace `getChannelCounts(ctx, { entityType, entityId })` with `readChannelCounts(ctx, '<type>', [row]).then((byId) => byId.get(row.id))`.
3. A pinned `memberships-queries.ts` passes `access: accessFrom(ctx)`, the channel row (`channel`, in place of `channelId`) and `statReads: memberStatReads(ctx)` to `memberCountsSelect`, and the channel id and `statReads` to `lastPostedAtOrder`, as `findMembersPaginated` does.
4. projectcampus: delete `deliverableActivityAsSeenBy`, since the gate drops the deliverable totals with their stamps, and replace `readsEveryDeliverableAt` in `member-counts.app.ts` with `readsWholeSubtree(accessFrom(ctx), 'deliverable', channelType, channel)`. Students then see no "N handed in": a role that should see it needs a whole read of deliverables in the matrix.
5. Frontend: read each channel count key and `membership`, and a member's `counts.memberships` keys, as optional, and show nothing where one is absent, never a `0`.
6. An aggregate the app counts in its own query, such as raak's `countTasksByStatus`, applies the list's read predicate or asks `readsWholeSubtree` first.
7. An app that sets its own `clientCacheVersion` raises it by one.

## Verify

```sh
pnpm check
DATABASE_TEST_PORT=<port> pnpm -C backend exec cross-env TEST_MODE=core vitest run src/modules/entities/helpers/channel-counts.test.ts
```

The config-driven test runs the app's own hierarchy and matrix: it fails where a count would reach a role that cannot read every row it counts.
