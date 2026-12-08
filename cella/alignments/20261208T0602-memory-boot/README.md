---
breaking: false
clientCacheBump: false
---

# A page load that keeps nothing on the device is described in `memory-boot.app.ts`

An app with a demo on sample answers describes that boot in the new `frontend/src/lib/memory-boot.app.ts` and exports
what shows over its layout from `frontend/src/modules/common/app/memory-boot-header.app.tsx`. Both stubs arrive with the
upgrade and describe no such boot.

## What & why

A demo that runs the signed-in app on sample answers changed nine template files: the entry, the router, the user and
interface stores, the per-user storage, the app layout and its guard, the account sheet and monitoring. Each now reads
`memoryBoot` from `frontend/src/lib/memory-boot.ts`. With one, the user, the cache, the interface choices and the
router's history stay in memory, and no stream, service worker or report starts.

## Blast radius

Apps that built such a boot into their own copies of those files. Every other app is unaffected: the stub answers
`null`. No database, lens or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. Return `{ path, loadFetch }` from `appMemoryBoot` for the page load that is the app's demo, and `null` for any other.
2. Export the demo's notice as `MemoryBootHeader`.
3. Remove the app's own changes of the nine files.
4. Keep `memory-boot.app.ts` free of an import that reads a store: `memoryBoot` is read before any store loads.

## Verify

```sh
pnpm check
```

Open the demo and reload: no IndexedDB database and no service worker belong to the page, and its requests are answered
in the browser.
