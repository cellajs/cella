---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: useBeforeUnload, beforeunload, reloadApp, ReloadPrompt
---

# A waiting release takes over by itself once no tab is in use

A release that waits behind the reload prompt now reloads the app's tabs by itself, ten minutes after the last input in
any of them. Unsaved work that asks nothing before the page closes is lost in that reload: an app's own form, editor or
running job passes it to `useBeforeUnload`, or calls `blockIdleTakeover`.

## What & why

A screen nobody touches, such as a dashboard on a wall, stayed on its release until a person clicked the prompt.
`watchForIdleTakeover` (`frontend/src/utils/idle-takeover.ts`) now runs while a release waits. A tab in use holds a
shared Web Lock. A tab that gets the lock alone hands control to the waiting service worker through
`takeOverAndReload`, and the other idle tabs reload with it.

## Blast radius

Every app with `has.pwa`. The template's forms call `useBeforeUnload`, and a pending mutation blocks the takeover.
Breaking only where an app keeps unsaved work that asks nothing before unload. No migration, lens or
`clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. List what the app holds in memory alone: a form without `useBeforeUnload`, text in an input that saves on submit, a job that runs in the tab.
2. Pass each to `useBeforeUnload(<it holds unsaved work>)`; around work no component holds, call `blockIdleTakeover()` and later the function it returns.
3. Where the app replaced `ReloadPrompt`, call `watchForIdleTakeover()` while a release waits, and the function it returns after.

## Verify

```sh
pnpm check
pnpm --filter frontend exec vitest run src/utils/idle-takeover.test.ts
```
