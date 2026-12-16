---
breaking: true
clientCacheBump: false
caughtBy: compiler
roots: backend, frontend, shared, cdc, yjs
---
<!-- review:unreviewed -->

# Names say their shape and their unit: config keys, `TTLCache` options and some exports are renamed

The config keys `maxBodySize`, `uploads.maxFileSize`, `localBlobStorage.maxFileSize`, `localBlobStorage.maxTotalSize` and a service's `tracedRequests` are `maxBodyBytes`, `maxFileBytes`, `maxTotalBytes` and `traceRequests`. `new TTLCache` takes `maxEntries` and `defaultTtlMs`, an entity module `hideMemberCount`, and `channelTabsInMenu` is `showsChannelTabsInMenu`. The codemod renames these and a few exports. A module-level constant in capitals is renamed by hand.

## What & why

Names follow the "Names by shape" rule in `cella/AGENTS.md`: a byte limit or a duration ends in its unit, a boolean option that asks for behaviour starts with its verb, a list is a plural noun and a record by key is `<value>By<Key>`. Renamed exports: `linkCardTypes`, `tenantStatuses`, `knownAuthMethods`, `secretColumnsByTable`, `secretLookingColumnsByTable`, `auditedColumnsByTable`, `nullChannelIdColumns`, `panelGlideMs`, `tooltipDelayMs`, `tooltipTimeoutMs`, `accountSets`, and the editor prop `showFillStatus`. Biome's `useNamingConvention` refuses a module-level constant in capitals.

## Blast radius

Every app: its `shared/config/config.default.ts` sets the renamed keys. Also an app that creates a `TTLCache`, hides a member count, imports a renamed export or keeps a module-level constant in capitals. No wire field, database column, stored key or locale key changed: no migration, no cache bump.

## Run

Pass any other folder of the app that reads `appConfig` too, such as a browser extension.

```sh
pnpm cella align run 20261216T1912-names-by-shape                                            # report only
pnpm cella align run 20261216T1912-names-by-shape -- rewrite backend frontend shared cdc yjs  # apply
```

## Manual steps

1. Caught by the compiler. `TTLCache` options built outside the call (`const options = { maxSize: 64, defaultTtl: 60_000 }`) take `maxEntries` and `defaultTtlMs`: the codemod lists such a call as `by hand`.
2. Caught by Biome in `pnpm check`, which has no fix for it. Rename each module-level constant in capitals the codemod lists (`MAX_ROWS` to `maxRows`), with its unit where it holds one (`TIMEOUT` to `timeoutMs`).
3. A file the codemod lists as `by hand` for an export names it without its module (a re-export, a comment) or declares the new name already: rename it there by hand.
4. Optional: a destructuring keeps its local name (`const { maxFileBytes: maxFileSize } = appConfig.uploads`). Rename the local to `maxFileBytes` where Uppy's own `maxFileSize` is passed as `maxFileSize: maxFileBytes`.

## Verify

```sh
pnpm cella align run 20261216T1912-names-by-shape   # 0 files to rewrite
pnpm check
```
