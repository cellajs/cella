---
breaking: true
clientCacheBump: false
caughtBy: tests
grep: sysAdminGuard, isSystemAdmin, withheldSystemRole, systemUserUpdateBodySchema, createSystemAdminUser, batchDeleteUsers, findSystemRoleHolders, systemRolesTable
---

# A system admin needs a second factor, proven on every write

The system role counts only for an account with a passkey or authenticator app, and on a request that is not a `GET`
only after a factor step-up: `userGuard` sets `ctx.var.isSystemAdmin` false and `ctx.var.withheldSystemRole`, and
`sysAdminGuard` and `tenantGuard` answer `step_up_required`. `createXRoute` refuses at load a non-`get` route behind
`sysAdminGuard` without `stepUpFactorGuard`. `~batch-delete` of users keeps every system admin's account, and the
system user update takes no `languageCode` or `newsletter`. A system-role account steps up only with its own passkey or
TOTP: an SSO sign-in never counts, setting up, deleting a factor and the MFA switch ask for a factor it holds, and its
first factor is set up with an emailed code alone.

## What & why

A lifted system admin cookie could delete the other system admins, connect a tenant to an institution with JIT on, and
write inside any tenant, with no second factor. `withheldSystemRole` in `user-guard.ts` reads the factor step-up,
`deleteUsersOp` keeps the refusals of `findRecoveryTarget`, and `systemUserUpdateBodySchema` omits the preferences.
Setting up a factor stepped the session up with it, so a lifted cookie of a fresh session, or the mailbox with MFA off,
set up a factor of its own and held system power. `readStepUp` reads `hasSystemRole` and closes both.

## Blast radius

Breaking for an app with its own write behind `sysAdminGuard` (the API refuses to boot), or its own check of
`isSystemAdmin` that answers a plain 403. A system admin without a factor acts as a plain user until they set one up
with an emailed code. A system admin who signs in through SSO proves their own factor on every write. A system admin
who loses every factor has no way back through the app: recovery refuses another system admin as its target. An app
with passkey and TOTP both off has no system admin. No database change.

## Run

No script: manual.

## Manual steps

1. Each app route with `sysAdminGuard` and a method other than `get` adds `stepUpFactorGuard` to `xGuard`, after `userGuard`.
2. Each app guard or handler that refuses a request on `!ctx.var.isSystemAdmin` throws `stepUpRequired(ctx.var.withheldSystemRole)` first when that is set, so the client can step up. A `GET` whose system admin branch signs or starts a write, as the upload token does, calls `requireStepUp(ctx, 'factor')` in that branch.
3. Each app reader that gives a system admin rows outside their memberships without a request (a job, a mail, a push, a stream) asks `findSystemPowerHolders` or `systemPowerSql` from `#/modules/auth/core`, never the `system_roles` row alone.
4. Each system admin account sets up a passkey or authenticator app before the upgrade deploys, and a second one where it can: a system admin who loses every factor has no way back through the app.
5. Each app test that acts as a system admin creates them with `createSystemAdminUser`, which now registers a passkey; a session the test backdates past ten minutes, or signs in with another method, steps up with that passkey before a write. A test that sets up a factor for a system admin without one steps up with an emailed code first.

## Verify

```sh
pnpm check
```

Start the API: it boots. As a system admin signed in more than ten minutes ago, `POST /users:batch-delete` and a
`PATCH` of an organization outside your memberships answer 403 `step_up_required`; after a step-up, the id of another
system admin comes back in `rejectedIds`. Without a factor, `GET /tenants` answers 403 `step_up_required` with
`methods: ['enroll']`.
