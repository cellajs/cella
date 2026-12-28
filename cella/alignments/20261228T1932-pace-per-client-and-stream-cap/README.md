---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: xCache, rangeResponseCache, permissionCacheKeyOf, tenantWriteCount, sync.range_cache_hits
---
<!-- review:unreviewed -->

# The range response cache and `xCache` are deleted, and the config holds the stream cap

An app adds `maxStreamsPerProcess` to its `config.default.ts` and removes `xCache: [rangeResponseCache('<type>')]` from its own list routes. `rangeResponseCache`, `permissionCacheKeyOf`, `tenantWriteCount` and the `xCache` route option no longer exist.

## What & why

The cache shared a range response only between readers with equal bindings, cursor and URL, which is rare in a large organization.

- A client reads a lane again no sooner than about a tenth of the frame's `jitterWindow` after its last read, on screen too (`fetch-prioritizer.ts`).
- A change frame's `jitterWindow` counts the streams that get the frame and has no cap.
- `appConfig.maxStreamsPerProcess` replaces the constant 5000.
- `insertWithinTenantQuota` counts once per twentieth of the room left.

## Blast radius

Every app: the new config key. An app with `xCache` on a route of its own, or a bench scenario that reads `sync.range_cache_hits`. No `clientCacheVersion` bump and no database change.

## Run

No script: manual.

## Manual steps

1. Caught by the compiler. Add `maxStreamsPerProcess: 5000` to the app's `config.default.ts`, beside `maxDevicesPerUser`; one tenant holds three quarters of it.
2. Caught by the compiler. Remove `xCache` and the `rangeResponseCache` import from each app list route.
3. Not caught by the compiler. Remove `sync.range_cache_hits` from an app bench scenario's thresholds or reports.
4. Not caught by the compiler. A quota test that inserts rows around the quota in one process: an insert that fits the room of the last count is not counted, and a changed quota counts again.

## Verify

```sh
pnpm check
pnpm test
```
