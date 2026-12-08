---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: buildChannelListReadWhere, resolveChannelCollectionReadScope, excludeHiddenWhere, ChannelListReadColumns, ChannelCollectionReadScope, resolveOrganizationReadScopes, buildOrganizationsReadWhere, findOrganizationsPaginated, organizationFlagsSelect, setupConfigSelect
---

# A channel list reads the rows the engine admits

Every channel list ANDs `readableChannelsWhere(ctx, table)` from `backend/src/permissions/readable-rows.ts` into its own paged query. It holds the rows `getValidChannel` admits for a read, the draft channels the caller reads among them, inside the request's tenant where the route has one. `resolveChannelCollectionReadScope`, `buildChannelListReadWhere`, `excludeHiddenWhere` and their types are gone. A list of another user's channels adds "that user holds a membership in the row" as a filter of its own, and the caller's own read decides each row.

## What & why

A channel list compiled its own SQL copy of the read rule, which skipped the access scopes, the self cells and `own`. raak's list of another user's projects skipped it entirely and served projects the caller cannot open. The single-row check and the list now read the same grants the engine resolves from the caller's memberships (`channelReadGrants` in `shared`, the draft rule among them), one as a check of a row and one as SQL, and `readable-rows.test.ts` holds them equal on the app's own hierarchy and matrix.

## Blast radius

Every app with a channel list of its own: raak's projects and workspaces, projectcampus's courses, course sections and projects. No `clientCacheVersion` bump, no lens, no database change. The template's organization list arrives changed.

## Run

No script: manual.

## Manual steps

1. In each channel list query, drop the membership join, `buildChannelListReadWhere` and `excludeHiddenWhere`, and AND `readableChannelsWhere(ctx, table)` with the list's own filters (search, organization, parent channel), as `findListedOrganizations` does. The query keeps its `limit`, `offset` and total.
2. `readableChannelsWhere` holds archived channels too: a list that leaves them out ANDs `eq(table.archived, false)` itself.
3. The caller's own list keeps `role` and `excludeHidden` as `inArray(table.id, <ids of the caller's memberships that pass them>)`, read from `ctx.var.memberships`, as `getOrganizationsOp` does.
4. A `displayOrder` sort orders by a subquery of the caller's membership row, as `findListedOrganizations` does.
5. Each list operation sets `included.membership` from `ctx.var.memberships`.
6. Another user's list (`memberUserId`) ANDs `exists(<that user's membership in the row>)` and the organizations where the caller sees them.
7. Any role whose read cell on its own channel is 0 loses that channel from its list and menu, raak's `workspace.guest` among them: give such a role `read: 1` where it should see its own.
8. raak: `get-projects.ts` loses `readScope` and `project-queries.ts` its two join modes; `memberUserId` follows step 6 and needs no `includeArchived` refusal, since only projects the caller reads are listed. `workspace-queries.ts` follows step 1.
9. projectcampus: delete `course/helpers/organization-read-scopes.ts` and `course/operations/resolve-listed-member-read-scopes.ts`; `course/channel-list-queries.ts` follows step 1 for courses, sections and projects; `get-courses.ts`, `get-course-sections.ts` and `project/operations/get-projects.ts` lose `discoveryScope`.
10. A test of the app's own that built a scope with the removed functions goes; `src/permissions/readable-rows.test.ts` covers the app's hierarchy and matrix.

## Verify

```sh
DATABASE_TEST_PORT=<port> pnpm -C backend exec cross-env TEST_MODE=core vitest run src/permissions/readable-rows.test.ts
pnpm check
```
