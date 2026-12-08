---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: getDefaultRole, roleFromClaims, defaultRole
generate: true
---

# A membership nobody picks a role for takes the least role, and `defaultRole` only preselects a form

The `role` columns of `memberships` and `invitations` lose their default: every insert names its role, which the
typecheck asks for. The pinned `backend/src/modules/auth/flows/sso/role-from-claims.app.ts` returns
`hierarchy.getLeastPrivilegedRole('organization')`, where it returned `getDefaultRole`. `defaultRole` is what the invite
and API key forms preselect, and no server path reads it.

## What & why

An institution sign-in inserted the organization's `defaultRole` with no inviter to check it, and both role columns
defaulted to that organization role on every channel type. An app that set the organization's `defaultRole: 'admin'`
for its invite form made every first sign-in an admin. The server now never reads `defaultRole`.

## Blast radius

Every app: one migration that drops two column defaults. An app insert without a role stops compiling. An app whose
`role-from-claims.app.ts` is the stub keeps `getDefaultRole` until it edits the file; it differs only when the
organization sets a `defaultRole`. No lens or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. Run `pnpm generate`: it writes `ALTER TABLE ... ALTER COLUMN "role" DROP DEFAULT` for `invitations` and `memberships`, and needs no hint or hand-written SQL.
2. Give each insert into `membershipsTable` or `invitationsTable` the typecheck names its `role`, and each raw SQL insert into either table a `role` column.
3. In `role-from-claims.app.ts`, replace `hierarchy.getDefaultRole('organization')` with `hierarchy.getLeastPrivilegedRole('organization')`, unless the app means to give institution sign-ins a higher role: then map the claims to it there.

## Verify

```sh
pnpm generate
grep -n getDefaultRole backend/src/modules/auth/flows/sso/role-from-claims.app.ts   # prints nothing
pnpm check
```
