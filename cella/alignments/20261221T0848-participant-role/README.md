---
breaking: true
clientCacheBump: false
caughtBy: tests
grep: validateLeastRoleOpensNothing, getLeastPrivilegedRole, lti-least-role
---
<!-- review:unreviewed -->

# The organization's last role is participant

An app with a channel below the organization names its last organization role `participant`, in `createRoleRegistry` and in `.organization()`, and deletes that role's rows from `shared/config/permissions-config.ts`. It renames the stored role of its organization memberships and invitations in a migration of its own.

## What & why

The hierarchy refuses to load when an organization with a channel below does not declare `participant` last, when one without declares it, or when another channel, `elevated` or `prepareRoles` names it. `configurePermissions` gives the role one cell, `read` on the organization, and refuses an app row for it. Invite, service account and API key forms offer `hierarchy.getInviteRoles`, which leaves it out. `validateLeastRoleOpensNothing` is gone: the role it judged holds no cell an app sets.

## Blast radius

Every app with a channel below the organization. raak names the role `participant` already; tracy and projectcampus name it `guest`, and projectcampus's also holds attachment cells at the organization. Stored roles change in the apps that rename. No wire or `clientCacheVersion` change from the template.

## Run

No script: manual.

## Manual steps

1. `shared/config/hierarchy-config.ts`: name the organization's last role `participant` in the registry and in `.organization()`, and keep the old name only where another channel declares it.
2. `shared/config/permissions-config.ts`: delete the rows of that role; the typecheck names each `channels.organization.participant(...)` left.
3. Any cell other than `read` on the organization that the old role held moves to a role the organization declares, or goes.
4. `pnpm generate --custom --name participant-role`, then in it: `UPDATE memberships SET role = 'participant' WHERE channel_type = 'organization' AND role = 'guest';` and the same for `invitations`, with the old name.
5. Own code that called `validateLeastRoleOpensNothing` drops the call, and an own invitation, service account or API key form offers `hierarchy.getInviteRoles` and preselects `hierarchy.getLeastInviteRole`.

## Verify

```sh
pnpm check
pnpm test:registry
```
