---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: cdcAwayPing, cdc-away-ping, membership.changed, invitation.changed
generate: true
---
<!-- review:unreviewed -->

# A membership signal goes to who may read the channel's people, and a stream ping is JSON

A handler of the live `membership.changed` or `invitation.changed` signal gets a `channelId` and runs only for users who may read that channel's people. The data of a stream ping is a `StreamPing` object, `shared/sync/cdc-away-ping` is deleted, and a product table with a nullable ancestor column gets a partial index.

## What & why

With thousands of open streams, one accepted invitation made every stream of the organization refetch its member lists.

- The live signal goes to users who hold `read` on a `user` row at the channel (`peopleToCheck`). A change of `hidden`, `muted` or `displayOrder` alone reaches only the member.
- The ping data is `StreamPing`: `cdcAway` and `reconnectSpreadMs`, the spread of the next reconnect.
- `channelRelationConstraints` indexes a nullable ancestor column `where <column> is not null`.

## Blast radius

An app with its own handler of these two signals, its own stream reader, or a product type with an optional ancestor. No `clientCacheVersion` bump. A page loaded before the release shows no CDC outage until it reloads.

## Run

No script: manual.

## Manual steps

1. Not caught by the compiler. Read the `read` cell on `user` in the app's permission config: a role without it no longer receives the live signal for another member's change.
2. Not caught by the compiler. An own handler of `membership.changed` or `invitation.changed` refreshes by the signal's `channelId`, which a signal missed while away does not carry.
3. Caught by the compiler. Code that compared ping data with `cdcAwayPing` parses it with `zStreamPing` from `sdk/zod.gen` and reads `cdcAway`.
4. `pnpm generate` alone is enough: it drops and creates the index of each nullable ancestor column of a product table.

## Verify

```sh
pnpm generate
pnpm check
pnpm test
```
