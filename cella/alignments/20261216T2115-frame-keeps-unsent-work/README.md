---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: extraLocalUserStores
---
<!-- review:unreviewed -->

# A platform's frame stores unsent work alone

A page inside a learning platform's frame binds no per-user database. Its drafts and queued writes live in the tab's session storage, and every other per-user store in memory. A store of your own that holds unsent work has to name the frame's storage.

## What & why

A platform may open in a shared browser, and no sign-out ends an embedded session, so the database outlived its person there. `bindFrameUser` in `frame-storage.ts` now binds the frame's person, and a launch by another person deletes what the last one left in the tab.

## Blast radius

Apps that run as an LTI tool and list a store in `extraLocalUserStores`. Outside a frame nothing changed.

## Run

No script: manual.

## Manual steps

1. Where an entry of `extraLocalUserStores` holds work the server does not have yet, give it the storage `draft-store.ts` uses: `isEmbedded ? frameKvStorage('<base>') : idbKvStorage('<base>')`.
2. Leave a store of preferences or view state as it is: in a frame it starts empty at each load.

## Verify

```sh
pnpm check
```

By hand, in a launched frame: no database named `embedded-<slug>:<user>` exists, and a half-written form is back after the frame reloads through a new launch.
