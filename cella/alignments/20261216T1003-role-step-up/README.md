---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: inviteMembers, updateMembership, startSsoConnect, stepUpGuard
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, 30ac481e) -->

# Giving a role that administers and connecting an institution account ask for a step-up

`inviteMembers` and `updateMembership` answer 403 `step_up_required` when the role they give administers, and `startSsoConnect` no longer takes a fresh sign-in as proof. An app that calls one of them itself wraps the call in `withStepUp`, and an app test whose admin gives such a role signs that admin in with a factor or a step-up.

## What & why

A session stolen right after sign-in could make itself outlast the session: by inviting a second admin, or by connecting an institution account. Both now ask the new `code` tier of `auth/core/step-up`: a held factor, else an emailed code. A role administers when it is elevated or holds `update` or `delete` on a channel type (`administersNothing` in `permissions/federation-roles.ts`). A route asks the same with `stepUpCodeGuard`.

## Blast radius

Every app. The template's members table, invite form and account page already open the step-up dialog. An app's own channel roles that administer ask for it too. No database or cache change.

## Run

No script: manual.

## Manual steps

1. Wrap each of the app's own calls of `inviteMembers`, `updateMembership` and `startSsoConnect` in `withStepUp` from `~/modules/auth/step-up`.
2. In app tests whose admin gives a role that administers, create the admin with `createFactorOrgUser`, or the session with `createTestSession(user, { steppedUpVia: 'email' })`.
3. Put `stepUpCodeGuard` on an app's own route that gives a person lasting access.

## Verify

```sh
git grep -nE "(inviteMembers|updateMembership|startSsoConnect)\(" -- frontend/src
pnpm check
pnpm test
```

Each call of the SDK function itself sits inside `withStepUp`; a call of a mutation hook needs nothing. Signed in without a second factor, invite someone as admin: the dialog asks for an emailed code, then the invitation goes out.
