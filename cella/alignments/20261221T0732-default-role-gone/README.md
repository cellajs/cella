---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: defaultRole, getDefaultRole
---
<!-- review:unreviewed -->

# A form preselects the least role

The `defaultRole` option of a channel and `hierarchy.getDefaultRole` are gone. An app deletes `defaultRole` from its hierarchy and calls `hierarchy.getLeastPrivilegedRole` where it called `getDefaultRole`. The invite and API key forms preselect the channel's least privileged role.

## What & why

`defaultRole` named a second role beside the least one that only two forms read. `validateDefaultRole` and `getDefaultRole` went with it, and the email previews, mocks, stories and tests that named "the member role" through `getDefaultRole` now read `getLeastPrivilegedRole`. One role per channel is left that needs no rank to give: the last of `roles`.

## Blast radius

raak (`defaultRole: 'member'` on project) and tracy (`defaultRole: 'member'` on organization). Their invite and API key forms start at the least role, and tracy's inherited tests that read `memberRole` from `backend/tests/fixtures.ts` get `guest`. No database, wire or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. `shared/config/hierarchy-config.ts`: delete `defaultRole` from each channel that names one.
2. Replace `hierarchy.getDefaultRole(` with `hierarchy.getLeastPrivilegedRole(` in own code, stories and tests.
3. An app that wants its forms to start at another role sets that role as the form's default value in its own copy of the form.
4. Own tests that used `memberRole` for a role with grants the least role lacks name that role themselves.

## Verify

```sh
pnpm check
pnpm test
```
