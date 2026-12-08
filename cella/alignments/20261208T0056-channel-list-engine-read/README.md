---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: buildChannelListReadWhere, resolveChannelCollectionReadScope, excludeHiddenWhere, ChannelListReadColumns, ChannelCollectionReadScope, resolveOrganizationReadScopes, buildOrganizationsReadWhere, findOrganizationsPaginated, organizationFlagsSelect, setupConfigSelect
---

# A channel list is the engine's read over candidate rows

Every channel list reads a page and its total through `listReadableChannels(ctx, channelType, candidateWhere, { orderBy, includeArchived, offset, limit })` in `backend/src/permissions/list-readable-channels.ts`, which answers `{ items, total }`. `resolveChannelCollectionReadScope`, `buildChannelListReadWhere`, `excludeHiddenWhere` and their types are gone. A list of another user's channels passes "that user holds a membership in the row" as `candidateWhere`, and the caller's own read decides each row.

## What & why

A channel list compiled its own SQL copy of the read rule, which skipped the scope mask, the self cells and `own`. raak's list of another user's projects skipped it entirely and served projects the caller cannot open. A list now reads the rows at or below the caller's memberships and keeps those `checkAccessBatch` and the draft rule admit, the decision `getValidChannel` makes for one row, so list and single read cannot disagree.

## Blast radius

Every app with a channel list of its own: raak's projects and workspaces, projectcampus's courses, course sections and projects. No `clientCacheVersion` bump, no lens, no database change. The template's organization list arrives changed. A list reads the columns a decision and its sort need of every candidate row of its type, and whole rows for its page alone.

## Run

No script: manual.

## Manual steps

1. In each channel list query, drop the membership join, `buildChannelListReadWhere` and `excludeHiddenWhere`, and call `listReadableChannels` with the list's own filters (search, organization, parent channel) as `candidateWhere`, `orderBy` from `getOrderColumns` and `includeArchived`.
2. The caller's own list keeps `role` and `excludeHidden` as `inArray(table.id, <ids of the caller's memberships that pass them>)` in `candidateWhere`, read from `ctx.var.memberships`, as `getOrganizationsOp` does.
3. A `displayOrder` sort orders by a subquery of the caller's membership row, as `findListedOrganizations` does.
4. In each list operation, replace the paginated query and its total with the `items` and `total` of `listReadableChannels`, passing it the operation's page window, and set `included.membership` from `ctx.var.memberships`.
5. Another user's list (`memberUserId`) passes `exists(<that user's membership in the row>)`, ANDed with the organizations where the caller sees them, as `candidateWhere`.
6. Any role whose read cell on its own channel is 0 loses that channel from its list and menu, raak's `workspace.guest` among them: give such a role `read: 1` where it should see its own.
7. raak: `get-projects.ts` loses `readScope` and `project-queries.ts` its two join modes; `memberUserId` follows step 5 and needs no `includeArchived` refusal, since only projects the caller reads are listed.
8. raak: `workspace-queries.ts` lists through `listReadableChannels(ctx, 'workspace', ...)`.
9. projectcampus: delete `course/helpers/organization-read-scopes.ts` and `course/operations/resolve-listed-member-read-scopes.ts`; `course/channel-list-queries.ts` builds `candidateWhere` for courses, sections and projects; `get-courses.ts`, `get-course-sections.ts` and `project/operations/get-projects.ts` lose `discoveryScope`.
10. A test of the app's own that built a scope with the removed functions goes; `src/permissions/list-readable-channels.test.ts` covers the app's hierarchy and matrix.

## Verify

```sh
DATABASE_TEST_PORT=<port> pnpm -C backend exec cross-env TEST_MODE=core vitest run src/permissions/list-readable-channels.test.ts
pnpm check
```
