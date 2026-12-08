---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: endLoneOrganizationMemberships, broughtAlong, organizationRoles, membershipsTable
generate: true
---

# A brought-along membership ends with the memberships that brought it, whatever its role

`memberships` gains `brought_along`: `insertMemberships` sets it on the organization and menu parent rows it brings
along, and `endBroughtAlongMemberships` (was `endLoneOrganizationMemberships`) ends a marked row once its holder has no
membership left that brings it. Run `pnpm generate` and add the backfill of `data.sql` with the app's shell roles. An
app path that inserts a brought-along row without `insertMemberships` sets `broughtAlong: true`.

## What & why

The end rule read the role: a person invited to the organization at a role a channel's `organizationRoles` names left
it with their last channel, and a menu parent's row never ended. The row now records its origin. A manager's role
change, an invitation of its holder to the row's channel (sent to them as a member, or accepted) and a launch or an
import of the row's own LTI context, at any role, clear the mark. A marked organization row that is the organization's
last admin stays when it would end, and loses its mark.
`MembershipBase`, and so `ActorBinding`, carries `broughtAlong`, which the API serves with each membership.

## Blast radius

Every app: one column and a backfill. Apps whose channels declare `organizationRoles` or a menu `subentityType`
change behaviour. A menu parent's row older than the upgrade stays unmarked and never ends. No lens or
`clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. Run `pnpm generate`: it writes `ALTER TABLE "memberships" ADD COLUMN "brought_along" boolean DEFAULT false NOT NULL`. Below it, add the `UPDATE` of `data.sql` with the organization roles some channel's `organizationRoles` names, other than the organization's most privileged. raak marks its `participant` rows and projectcampus its `guest` rows, LTI and SSO seats among them, which keeps today's end for every existing row.
2. Find each insert into `membershipsTable` outside `insertMemberships` that writes a row another membership brings along, and set `broughtAlong: true` on it: an unmarked row is kept for good. A copy of a whole row, as raak's `moveWorkspaceMemberships`, keeps the mark. Neither app has such an insert today.
3. Give each `MembershipBase` an app builds by hand, in mocks and tests, `broughtAlong`.
4. An app whose shell role also holds people invited to the organization, as projectcampus's `guest` does, settles its own checks of "in the organization", such as self-join: count a role above the shell role, or a row whose `broughtAlong` is false. An institution's role reaches the organization row through `role-from-claims.app.ts`, under the cap of `capFederationRole`.

## Verify

```sh
pnpm generate
pnpm check
```

Invite someone to the organization at a role a channel's `organizationRoles` names, add them to a channel and remove
them from it: they stay in the organization. Someone who joined only through that channel leaves the organization a
moment after the removal. In an app with a menu parent, a person removed from their last child channel under it leaves
the parent too.
