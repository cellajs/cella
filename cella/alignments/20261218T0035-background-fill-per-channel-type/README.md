---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: withMenuArchived, includeArchived
---
<!-- review:unreviewed -->

# The background fill takes its queries per channel type

`backgroundFillQueries` in `frontend/src/background-fill.app.ts` is one object keyed by channel type. Each entry takes a `BackgroundFillPlace` (`tenantId`, `organizationId`, `channelId`) and returns the product lists to prime for that channel. The fill adds the channel's members list itself.

## What & why

Every app copied the same members query and `switch` into this file, and a channel type left out of the `switch` failed nothing. The object is typed `satisfies Record<ChannelEntityType, …>`: a missing channel type fails the type check. `BackgroundFillParams` is gone. The fill also skips archived channels, as it skips hidden ones. The menu asks for archived channels itself: `menuListParams(userId)` gives the params of its list reads, for an app's own menu reads too.

## Blast radius

Every app: its `background-fill.app.ts` keeps the old function, which the compiler refuses. Apps with an archivable channel can drop the `includeArchived` they add for the menu. No wire shape or database change.

## Run

No script: manual.

## Manual steps

1. Rewrite `frontend/src/background-fill.app.ts` as the template's file has it: one entry per channel type, `satisfies Record<ChannelEntityType, (place: BackgroundFillPlace) => BackgroundFillQuery[]>`.
2. Move each `case` body's product queries into its entry, for example `project: ({ tenantId, organizationId, channelId }) => [tasksCanonicalOptions({ tenantId, organizationId, projectId: channelId })]`.
3. A channel type with nothing to prime gets `() => []`.
4. Drop `membersListQueryOptions`, `memberListLimit`, `queryOrganizationId` and `addMembersQuery` from the file: the fill adds the members list for every channel.
5. `channelId` is the menu item's id; `organizationId` is its organization's id, for an organization its own id.
6. A `listQuery` that adds `includeArchived` for the menu (`withMenuArchived`, `{ ...params, includeArchived: 'true' }`) drops it: the menu passes it through `menuListParams(userId)`.
7. Keep such a wrapper only where search and pickers should list archived channels too.
8. An app's own read of the menu's lists from the cache passes `menuListParams(userId)`, or its query key misses the menu's.

## Verify

```sh
grep -rn "BackgroundFillParams\|addMembersQuery" frontend/src   # nothing
grep -rn "withMenuArchived\|includeArchived: 'true'" frontend/src   # only where search keeps archived channels
pnpm check
```
