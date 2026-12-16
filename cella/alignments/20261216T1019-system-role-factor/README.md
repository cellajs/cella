---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: requireSystemAdmin, sysAdminGuard, isSystemAdmin
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, 84fbc50c) -->

# A system admin reads only on a session that proved a factor, and an SSO identity ends with its connection

The system role counts on a `GET` only once the session proved the admin's passkey or authenticator app, by the sign-in or a step-up. An app route that reads system data calls `requireSystemStepUp` on entry, as `/system` does. Deleting a connection now deletes the SSO identities that came through it.

## What & why

With MFA off, a magic link or an institution's login was enough to read every system route. `userGuard` now asks the new step-up tier `system`, and `isSystemAdmin` of `/me` is also true while that step-up is still owed, so the system panel stays in the menu. A deleted connection left its SSO identities behind, unlisted, for a later connection to pick up.

## Blast radius

System admins with MFA off who sign in by magic link or SSO confirm their factor once per session. After a connection is deleted and created again, its people connect through the recovery link. No database or cache change.

## Run

No script: manual.

## Manual steps

1. In a route of the app's own that calls `requireSystemAdmin` outside `/system`, add the `loader` of `frontend/src/routes/_app/system/route.tsx`, which awaits `requireSystemStepUp`. Not in `beforeLoad`: the dialog's host is not mounted yet there.
2. In app tests that read a system route with `authMethod: 'magic'`, let the session prove a factor: `createTestSession(admin)` signs in with a passkey.

## Verify

```sh
git grep -n "requireSystemAdmin" -- frontend/src
pnpm check
pnpm test
```

Signed in by magic link as a system admin who holds a factor and has MFA off, open the system panel: the dialog asks for the factor, then the tables load.
