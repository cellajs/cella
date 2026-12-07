---
breaking: true
clientCacheBump: false
caughtBy: tests
grep: sysAdminGuard, isSystemAdmin, withheldSystemRole, systemUserUpdateBodySchema, createSystemAdminUser, batchDeleteUsers
---

# A system admin needs a second factor, proven on every write

The system role counts only for an account with a passkey or authenticator app, and on a request that is not a `GET`
only after a factor step-up: `userGuard` sets `ctx.var.isSystemAdmin` false and `ctx.var.withheldSystemRole`, and
`sysAdminGuard` and `tenantGuard` answer `step_up_required`. `createXRoute` refuses at load a non-`get` route behind
`sysAdminGuard` without `stepUpFactorGuard`. `~batch-delete` of users keeps every system admin's account, and the
system user update takes no `languageCode` or `newsletter`.

## What & why

A lifted system admin cookie could delete the other system admins, connect a tenant to an institution with JIT on, and
write inside any tenant, with no second factor. `withheldSystemRole` in `user-guard.ts` reads the factor step-up,
`deleteUsersOp` keeps the refusals of `findRecoveryTarget`, and `systemUserUpdateBodySchema` omits the preferences.

## Blast radius

Breaking for an app with its own write behind `sysAdminGuard` (the API refuses to boot), or its own check of
`isSystemAdmin` that answers a plain 403. A system admin without a factor acts as a plain user until they set one up.
An app with passkey and TOTP both off has no system admin. No database change.

## Run

No script: manual.

## Manual steps

1. Each app route with `sysAdminGuard` and a method other than `get` adds `stepUpFactorGuard` to `xGuard`, after `userGuard`.
2. Each app guard or handler that refuses a request on `!ctx.var.isSystemAdmin` throws `stepUpRequired(ctx.var.withheldSystemRole)` first when that is set, so the client can step up.
3. Each system admin account sets up a passkey or authenticator app before the upgrade deploys.
4. Each app test that acts as a system admin creates them with `createSystemAdminUser`, which now registers a passkey; a session the test backdates past ten minutes, or signs in with another method, steps up before a write.

## Verify

```sh
pnpm check
```

Start the API: it boots. As a system admin signed in more than ten minutes ago, `POST /users:batch-delete` and a
`PATCH` of an organization outside your memberships answer 403 `step_up_required`; after a step-up, the id of another
system admin comes back in `rejectedIds`. Without a factor, `GET /tenants` answers 403 `step_up_required` with
`methods: ['enroll']`.
