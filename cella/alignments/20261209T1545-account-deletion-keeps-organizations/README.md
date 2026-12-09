---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: deleteAccounts, findOrganizationsHeldOnlyBy, last_admin
---

# Deleting an account never deletes an organization

`deleteAccounts` (`backend/src/modules/user/operations/delete-accounts.ts`) takes no `by` and refuses with 409
`last_admin`, before any write, while a user it deletes is the last admin of an organization whose tenant is not
deleted. `findOrganizationsHeldOnlyBy` becomes `findOrganizationsLeftWithoutAdmin`. A system admin's `batchDeleteUsers`
answers such a target in `refusedIds`, and an anonymous sign-out ends its demo through the organization delete
(`endDemosOf`) before it deletes the account.

## What & why

An account's deletion marked deleted the tenant of each organization whose other members had no proven address, and
sent no `organization.deleted`. Now the last admin makes another member an admin, or deletes the organization, first.
The refusal names the organizations in `organizationIds` and `organizationNames`, and the delete-account dialog lists
them. `DeleteItems` counts an answer's `refusedIds` as not deleted and warns about them.

## Blast radius

Behaviour only. A raak user who is an organization's last admin and deletes their account sees "An admin is needed"
with the organization's name, and keeps the account. raak and projectcampus call `deleteAccounts` from template files
only: no code change. No database, lens or cache change.

## Run

No script: manual.

## Manual steps

1. An app's own call of `deleteAccounts` drops `by` and expects 409 `last_admin`; a batch first refuses the targets `findOrganizationsLeftWithoutAdmin` returns, as `deleteUsersOp` does.
2. An app's own call of `findOrganizationsHeldOnlyBy` moves to `findOrganizationsLeftWithoutAdmin`, which ignores proven addresses and returns one row per admin it would strand.
3. An app flow that makes an anonymous account an organization's admin, other than the demo, deletes that organization at the sign-out as `endDemosOf` does; otherwise the sign-out answers 409.

## Verify

```sh
git grep -nE "findOrganizationsHeldOnlyBy|deleteAccounts\(.*by:" -- backend   # no output
pnpm check
```

By hand: as the only admin of an organization, Delete account answers 409 `last_admin`, the toast says "An admin is
needed" and the dialog names the organization; account and organization stay. In the system users table, deleting that
admin beside another user deletes the other and warns "User could not be deleted".
