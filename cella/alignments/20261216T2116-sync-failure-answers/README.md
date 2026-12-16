---
breaking: true
clientCacheBump: true
caughtBy: compiler
grep: replayRetry, fetchMemberships, refetchMembershipRoles, productBindings
generate: true
---
<!-- review:unreviewed -->

# Sync failures have one answer each

Rename `replayRetry` to `syncWriteRetry`, and `fetchMemberships` and `refetchMembershipRoles` to `refetchMemberships`. An app with `productBindings` generates a migration for its triggers.

## What & why

Every write with an `stx` is sent again until the server decides it, where an online one was given up after three tries. A client stores the roles its lists were read under and reads them again when the roles differ. The trigger of a product binding moves the host's `boundVersion` for published rows alone. CDC drops a slot at the WAL bound whatever held it up, and rebuilds the books for every new slot. [Failure modes](../../docs/sync-engine/FAILURE_MODES.md) lists them.

## Blast radius

Every app drops its stored cache once and keeps queued writes. Apps with `productBindings` get a migration. No wire shape changed.

## Run

No script: manual.

## Manual steps

1. Rename a call of `replayRetry` to `syncWriteRetry`, and one of `fetchMemberships` or `refetchMembershipRoles` to `refetchMemberships`. A `vi.mock` factory names them as strings the compiler does not read.
2. With `productBindings` declared, run `pnpm generate`: it writes the trigger functions again, and no statement of your own is needed.

## Verify

```sh
grep -rnE "replayRetry|\bfetchMemberships|refetchMembershipRoles" frontend/src   # 0
pnpm generate   # with bindings: one migration. Without: no change
pnpm check
```
