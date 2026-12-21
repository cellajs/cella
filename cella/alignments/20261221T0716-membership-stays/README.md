---
breaking: true
clientCacheBump: true
caughtBy: compiler
grep: broughtAlongRole, broughtAlong, brought_along, validateBroughtAlongRoleOpensNothing, broughtAlongOrganizationRole, organizationMembershipBroughtAlong, endBroughtAlongMemberships, clearBroughtAlong
generate: true
---
<!-- review:unreviewed -->

# An organization membership stays once given

An app deletes `broughtAlongRole` from `.organization()` in its hierarchy and runs `pnpm generate`, which drops `memberships.brought_along`. A first membership in a channel below the organization still gives the organization's least role, and that membership now stays until someone removes it.

## What & why

The `broughtAlongRole` option, the `broughtAlong` column and response field, and the queries that ended such a row (`endBroughtAlongMemberships`, `endBroughtAlongMembershipsOfChannels`, `clearBroughtAlong`) are gone. `insertMemberships` gives the role `hierarchy.getLeastPrivilegedRole('organization')`, the role an app had to name before. One kind of membership is left, which removes the rule that ended a row with its holder's last membership below.

## Blast radius

Every app with a channel below the organization: raak, tracy and projectcampus name `broughtAlongRole`. One column drop, one response field less, `clientCacheVersion` raised. A person who leaves their last channel below the organization keeps the organization membership.

## Run

No script: manual.

## Manual steps

1. `shared/config/hierarchy-config.ts`: delete `broughtAlongRole` from `.organization()`. The last role of `roles` is the one given.
2. Run `pnpm generate`. It writes `ALTER TABLE "memberships" DROP COLUMN "brought_along";` and needs no hints. Rows that held `true` become memberships like any other.
3. Own code that read `broughtAlong` on a membership drops the read. `broughtAlongOrganizationRole()` is `hierarchy.getLeastPrivilegedRole('organization')`, `organizationMembershipBroughtAlong` is `organizationMembershipFor`, and `validateBroughtAlongRoleOpensNothing` is `validateLeastRoleOpensNothing`.
4. An app with `lti` on in some mode: `validateLeastRoleOpensNothing` judges the organization's last role at boot once a channel sits below the organization. That role is not elevated and grants nothing on `user` or on those channels.
5. An app that sets its own `clientCacheVersion` raises it.

## Verify

```sh
pnpm generate
pnpm check
pnpm test:registry
```
