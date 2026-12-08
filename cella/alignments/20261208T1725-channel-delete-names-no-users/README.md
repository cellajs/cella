---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: formerMemberIds
---

# A channel's delete names no users: the organization's rows tell whose brought-along memberships end

Delete each read of `formerMemberIds` from a listener on a channel's `.deleted` event, and from the fixtures of its
tests. A listener that ended brought-along memberships with it calls `endBroughtAlongMemberships({ organizationId })`,
which finds the holders itself when `userIds` is left out.

## What & why

The CDC worker collected the users of a deleted channel's cascaded memberships as `formerMemberIds` and carried them
through its message, the socket schema and `RowActivityEvent`, for one listener. `memberships-listeners.ts` now passes
the organization alone, and `findHoldersOfUnheldBroughtAlongMemberships` reads who holds a marked row nothing brings
along. The worker holds no membership rule, and a row an earlier failure left behind ends at the organization's next
channel delete.

## Blast radius

Apps with a listener that reads `formerMemberIds`; the template had one. No database change, lens or
`clientCacheVersion` change. An API of the previous release ends nothing for a channel deleted while the new worker
runs beside it: the organization's next channel delete does.

## Run

No script: manual.

## Manual steps

1. Search the app's listeners and test fixtures for `formerMemberIds` and delete each read; a listener that needs the people of a deleted channel selects them by its own rule from the organization's rows.

## Verify

```sh
pnpm check
```
