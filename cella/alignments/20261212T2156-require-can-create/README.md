---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: canCreateEntity
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, 03e457c9) -->

# The create check is named requireCanCreate

`canCreateEntity` from `#/permissions/can-create` is now `requireCanCreate`, with the same arguments and refusals: every
create operation of an app that calls it, and every test that mocks it, takes the new name.

## What & why

`canCreateEntity` read as a question, but it answers nothing and throws 403, 409 or 500: a call looked like a permission
check whose answer is ignored. A function that refuses by throwing is `require<What>`. A few exported names that promised
another kind of value changed with it, listed in step 3.

## Blast radius

Every app with a create operation of its own, in one to five files. Names only: no behavior, API, cache or database
change.

## Run

No script: manual.

## Manual steps

1. Caught by the compiler. Rename the import and each call: `canCreateEntity(ctx, …)` becomes `requireCanCreate(ctx, …)`, in comments too.
2. Not caught by the compiler. A `vi.mock('#/permissions/can-create', …)` factory returns `requireCanCreate`.
3. Caught by the compiler, where an app uses them. `onRowsRemoved` and `publishRowsRemoved` take `softDeleted` for `tombstones`, `UnsavedYDoc` has `parkReason` for `parked`, a Yjs connection's session `presenceLive` for `presence`, and `ctx.var` `systemRoleStepUpMethods` for `withheldSystemRole`. `mutationRetryDelay` is `retryDelayMs`, `isEncrypted` of `#/lib/matrix` is `readEncryption`, and `worstStatus` of the status entries is `worstEntryStatus`.

## Verify

```sh
pnpm check
pnpm test
```
