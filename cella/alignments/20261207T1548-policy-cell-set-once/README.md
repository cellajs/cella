---
breaking: true
clientCacheBump: false
caughtBy: tests
grep: getPolicyPermissions, roles.all, deleteMembershipsByIds, requireRoleAssignment, configureWidePermissions
---

# A channel role is set once, ordered as its cells agree, and manages a channel below only when elevated

`getPolicyPermissions` is gone from `shared`. App code reads a cell through `` buildPolicyIndex(policyMatrix, entityType).get(`${channelType}:${role}`) ``.
`configurePermissions` refuses at load a channel role set twice on one entity type, a role order the cells contradict,
and an `update` or `delete` cell a role that is not elevated holds on a channel below its own: an app's
`permissions-config.ts` sets each role once, and its `hierarchy-config.ts` lists each channel's roles most to least
privileged, the elevated ones first. A member operation checks through `requireMemberManagement`.

## What & why

A second call for one channel role made the engine and the list scopes read different cells: the setter now throws, and
every reader goes through `buildPolicyIndex`. The declared role order is the rank grants read, and the load now refuses
an order the cells contradict. A parent role's `update` or `delete` on a channel below handed out every role there: only
an elevated role may hold one, and `requireMemberManagement` runs the checks of every member operation.

## Blast radius

Breaking for an app that calls `getPolicyPermissions` or `deleteMembershipsByIds` (the typecheck names each site), or
whose config sets a role twice, orders roles against their cells or lets a plain role manage a channel below: it fails
at load, in every process and test. No migration or lens.

## Run

No script: manual.

## Manual steps

1. Replace `getPolicyPermissions(getEntityPolicies(policyMatrix, type), channelType, role)` with `` buildPolicyIndex(policyMatrix, type).get(`${channelType}:${role}`) ``.
2. Where `permissions-config.ts` calls one `channels.<channel>.<role>(…)` twice for one entity type, merge both into one call with the cells the app means.
3. Where `hierarchy-config.ts` passes `roles.all` to a channel, list its roles most to least privileged, the elevated ones first.
4. Where the load names a role holding a channel or `user` cell a role declared before it lacks, reorder the roles or give the earlier role the cell.
5. Where the load names the least role holding a cell another role lacks, give that cell to every role of the channel or take it from the least one.
6. Where the load names a role that is not elevated holding `update` or `delete` on a channel below its own, elevate the role or give the cell to a role of that channel.
7. An app's own member operation (an invite, a role change, a removal, an invitation's withdrawal or resend) calls `requireMemberManagement` in place of `getValidChannel`, `requirePeopleRead` and `requireRoleAssignment`.
8. A call of `deleteMembershipsByIds(ctx, { ids })` becomes `{ rows: ids.map((id) => ({ id })) }`, with `heldRole` on each row the caller checked.
9. An app's test matrix the load refuses: a parent manager goes through `configureWidePermissions(callback, makeWideHierarchy({ organization: ['admin'] }))`, random cells through `inRoleOrder`.

## Verify

```sh
pnpm check   # its sdk step loads the permissions config
```
