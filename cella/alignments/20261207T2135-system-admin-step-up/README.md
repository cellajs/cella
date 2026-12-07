---
breaking: true
clientCacheBump: false
caughtBy: tests
grep: sysAdminGuard, systemUserUpdateBodySchema, createSystemAdminUser, batchDeleteUsers
---

# Every system admin write needs a second factor proven on the session

`createXRoute` refuses at load a route whose `xGuard` holds `sysAdminGuard`, whose method is not `get` and which lacks
`stepUpFactorGuard`. An app's own system write adds the guard. `~batch-delete` of users leaves the caller's own account
and every other system admin's in `rejectedIds`, and the system user update takes no `languageCode` or `newsletter`.

## What & why

A lifted system admin cookie could delete the other system admins and connect a tenant to an institution with JIT on,
with no second factor. Every system write now asks for `stepUpFactorGuard`, `deleteUsersOp` keeps the refusals of
`findRecoveryTarget`, and `systemUserUpdateBodySchema` omits the user's preferences.

## Blast radius

Breaking for an app with its own write route behind `sysAdminGuard`: the API refuses to boot until it adds the guard.
Support needs a passkey or authenticator app to write. No database change, no `clientCacheVersion` bump. An app
without its own system routes only meets the step-up in the system panel.

## Run

No script: manual.

## Manual steps

1. Each app route with `sysAdminGuard` and a method other than `get` adds `stepUpFactorGuard` to `xGuard`, after `userGuard`.
2. Each app test that drives a system write as a system admin creates them with `createSystemAdminUser`, which now registers a passkey; a session the test backdates past ten minutes, or signs in with another method, steps up first.

## Verify

```sh
pnpm check
```

Start the API: it boots. As a system admin signed in more than ten minutes ago, `POST /users:batch-delete` answers
403 `step_up_required`; after a step-up, the id of another system admin comes back in `rejectedIds`.
