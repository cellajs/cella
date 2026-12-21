---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: roleFromClaims, role-from-claims, capFederationRole
---
<!-- review:unreviewed -->

# A federation gives the least role

An institution sign-in and an LTI provisioning give the organization's least privileged role, and nothing maps a claim or an LTI role to a higher organization role. An app deletes its `backend/src/modules/auth/flows/sso/role-from-claims.app.ts` and drops its uses of `capFederationRole` and of the `federated` option of `insertMemberships`.

## What & why

`roleFromClaims`, `capFederationRole` and `federated` are gone. `insertSsoMembership` and `applyLtiRole` give `hierarchy.getLeastPrivilegedRole('organization')`, and an organization membership a person holds keeps its role at a launch: it no longer goes up. The cap changed an answer only where an app's mapping asked for more than the least role, which no inviter had allowed.

## Blast radius

An app with `sso` or `lti` on. The template's and projectcampus's `roleFromClaims` answered the least role already. An app whose `ltiContextRole` mapped an organization-level context to a middle role that administers nothing now gives the least role there. No database, wire or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. Delete `backend/src/modules/auth/flows/sso/role-from-claims.app.ts`: template code no longer imports it.
2. An app that gave a higher organization role from a claim or an LTI role gives it by invitation, or raises the membership in an operation of its own after the sign-in.
3. `ltiContextRole` still decides the role in a channel below the organization and who sets a context up. Its answer for the organization no longer sets the organization role.

## Verify

```sh
pnpm check
pnpm --filter backend exec vitest run tests/sign-in/sso tests/lti-tool-launch
```
