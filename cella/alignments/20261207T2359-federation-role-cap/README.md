---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: roleFromClaims, mayUpdateOrganization, carryRole
---

# A federation gives at most the highest role that administers nothing

`roleFromClaims` in the pinned `backend/src/modules/auth/flows/sso/role-from-claims.app.ts` returns `OrganizationRole`.
An institution sign-in, an LTI launch and an LTI import pass the organization role they ask for through
`capFederationRole` (`backend/src/permissions/federation-roles.ts`): the highest role at or below it that is not
elevated and holds no `update` or `delete` cell on its channel or one below. An LTI admission caps the menu parent
membership it brings along the same way. `mayUpdateOrganization` is gone, and the API refuses to boot with `lti` or
`sso` on while the organization's least role administers anything.

## What & why

LTI lowered an organization role only below one that may update the organization, so an elevated role that cannot
update passed, and a section launch carried its staff role to the parent course. An institution sign-in inserted
whatever `roleFromClaims` answered, typed as any channel's role. `administersNothing` now judges both, and
`validateLeastRoleAdministersNothing` runs at boot.

## Blast radius

Every app with `lti` or `sso` on. A mapping that answers a role that administers something now gives a lower one, and
a `carryRole` menu entry gives a sub-channel's LTI members a lower parent role. An app whose role union is wider than
the organization's fails the typecheck until step 1. No migration.

## Run

No script: manual.

## Manual steps

1. In `role-from-claims.app.ts`, type the return as `OrganizationRole` from `shared` and drop the `MembershipModel` import.
2. Check each role your mapping answers with `administersNothing('organization', role)`: one that fails gives the highest below it that passes, and a person who needs more gets it from an admin.
3. With `lti` on and a `menuStructure` entry with `carryRole`, check each sub-channel role with `administersNothing(parentType, role)` the same way: an LTI launch there now gives the parent at most that role.
4. If the API stops at boot with `the least privileged organization role ... administers`, make the organization's last role neither elevated nor holding `update` or `delete` on the organization.

## Verify

```sh
pnpm check
pnpm -C backend exec cross-env TEST_MODE=core vitest run tests/federation-roles.test.ts
```

The test passes the app's own config. An institution sign-in whose mapping answers the organization's most privileged
role creates a membership at the highest organization role that administers nothing.
