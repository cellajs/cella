---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: organizationRoles, getOrganizationRole, resolveOrganizationMembershipRole, broughtAlongOrganizationRoles, validateBroughtAlongRolesOpenNothing
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, c4eb69bd) -->

# The organization names the role a channel membership brings along

In `shared/config/hierarchy-config.ts`, delete every `organizationRoles` map and add `broughtAlongRole` to
`.organization()`, naming its last role. A hierarchy with a channel below the organization does not load without it.
`getOrganizationRole`, `resolveOrganizationMembershipRole` and `broughtAlongOrganizationRoles` are gone: read
`hierarchy.broughtAlongRole`.

## What & why

The only safe value of an `organizationRoles` entry was the organization's last role, the one role every inviter may
assign, and the invite's check of the brought-along role could not refuse it. The hierarchy builder now takes that role
once as `broughtAlongRole`, refuses any role but the last, and refuses a channel below an organization that names none.
`mayInvite` checks the channel role alone. `validateBroughtAlongRolesOpenNothing` is `validateBroughtAlongRoleOpensNothing`.

## Blast radius

Every app with a channel below the organization, and every test hierarchy that declares one. Stored memberships keep
their role. No database change, lens or `clientCacheVersion` bump. An app whose only channel is the organization does
nothing.

## Run

No script: manual.

## Manual steps

1. In `shared/config/hierarchy-config.ts`, add `broughtAlongRole: '<role>'` to `.organization({ ... })`, naming its last role, and delete each `organizationRoles` line.
2. Where a map named a role other than the last, declare that role last or let new memberships come in at the last role: the permissions config refuses at load a last role that holds a grant another role lacks.
3. In the app's own tests, name a `broughtAlongRole` on the organization of every hierarchy that declares a `.channel()`.
4. Replace app calls of `getOrganizationRole`, `resolveOrganizationMembershipRole` and `broughtAlongOrganizationRoles` with `hierarchy.broughtAlongRole`, and drop the role argument of `organizationMembershipBroughtAlong`.

## Verify

```sh
pnpm check
pnpm test
```

A hierarchy that lacks the role fails at load with `names no broughtAlongRole`.
