---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: isViewingChannel, getScopeSeq, flushChannelViewNow, enqueueCatchupRange, resetCircuitBreaker, noteOwnMembershipWrite, isOwnMembershipEcho, rereadWhenRefused, refetchRefusedAfterHold, isReadBudgetRefusal
---

# Sync reads per organization, and the API client holds reads on a spent budget

A synced list passes `syncedListOptions` its organization and tenant, without a `channelId`: the sync engine keeps one cursor per organization and product type. A module's own handling of a refused read, of the stream's circuit breaker and of its own membership echo goes: the API client, the stream manager and the signal's `requestId` do that work.

## What & why

The cursor per channel missed rows in lists that span channels, and three tiers decided what to read. Range reads now cover the organization, on two tiers: on screen and background (`sync/on-screen.ts`). `apiFetch` holds every GET while the read budget is spent, which replaces the per-reader retries. The stream backs off without a circuit breaker. `channelUpdateOptions` refetches nothing when it settles, since `channel.updated` refreshes every tab. `membership.changed` names the request that wrote it.

## Blast radius

An app product module that passes `channelId` to `syncedListOptions`, and app code that calls the removed stream or budget names. The stored sync state migrates by itself. No `clientCacheVersion` bump of its own, no lens, no database change.

## Run

No script: manual. Run `20261208T1810-query-vocabulary` and `20261208T1811-query-call-shapes` first: the steps below use their names.

## Manual steps

1. `syncedListOptions(options, { organizationId, tenantId, channelId })` drops `channelId`.
2. A range fetch registered through `registerEntityQueryKeys(keys, rangeFetch)` reads the whole organization when its request carries no `channelId`, and passes a `channelId` it gets on as the list's channel filter: a sync read passes none, a channel export passes one. A comment that says a sync read names the channel goes.
3. A list that passes `{ organizationId, tenantId }` to `syncedListOptions` may drop `staleTime: syncStaleTime`, the default there; every other synced list keeps the `staleTime` it names.
4. A detail's options that seed `initialData` from the list cache spread `...detailSeed<Row>(type, id)`, which answers the row with the time its list was read.
5. Delete a module's own retry, wait or toast for a 429 on a read: `apiFetch` holds the read and sends it again.
6. A channel update of the app's own may drop a list refetch in `onSettled`: the `channel.updated` signal refreshes the lists in every tab.
7. `streamManager.resetCircuitBreaker()` becomes `streamManager.forgetFailures()`.
8. A handler of `membership.changed` that told its own echo by time reads the signal's `requestId` with `isOwnWrite` from `~/lib/own-writes`.

## Verify

```sh
pnpm check
pnpm test
```
