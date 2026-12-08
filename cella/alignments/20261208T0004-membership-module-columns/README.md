---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: membershipColumns, extraFields
---

# A module's membership columns never name the membership or an entity's id column

A `membershipColumns` resolver in `defineBackendModule` and an `extraFields` of `insertMemberships` return
`MembershipModuleColumns` (`backend/src/lib/module.ts`): no `id`, `tenantId`, `channelType`, `channelId`, `userId`,
`role` or entity id column such as `organizationId` or a channel's `<type>Id`. `insertMemberships` spreads them first,
so the membership's own columns win.

## What & why

The resolver's result was spread after the tenant, channel, id columns and role, so a module could file a membership
under a channel by writing that channel's id column. The permission engine and the people scopes read those columns as
where the membership sits: a project membership filed under a workspace became a row of that workspace, whose people
an elevated workspace role reads.

## Blast radius

An app whose resolver returns an entity's id column fails the typecheck, and its stored rows keep that value until it
moves them. An app without a resolver is unaffected. No change in the template's schema, lens or `clientCacheVersion`.

## Run

No script: manual.

## Manual steps

1. Give the value the resolver wrote into an id column a column of the app's own, such as `folderId` on `memberships` in a pinned `memberships-db.ts`, or a table of its own keyed by the membership: raak files a project membership under a workspace with `workspaceId`.
2. Return that column from the resolver, and read it where the app read the id column for the filing, such as the menu and the workspace's boards.
3. Run `pnpm generate`, then add a statement to the migration that copies the old values and clears them, such as `UPDATE memberships SET folder_id = workspace_id, workspace_id = NULL WHERE channel_type = 'project' AND workspace_id IS NOT NULL;`.

## Verify

```sh
pnpm check
```

A count of memberships whose id column names a channel that is no ancestor of their channel is zero, such as
`SELECT count(*) FROM memberships WHERE channel_type = 'project' AND workspace_id IS NOT NULL;` in raak.
