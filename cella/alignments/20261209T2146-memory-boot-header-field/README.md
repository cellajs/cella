---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: MemoryBootHeader
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, c3545f74) -->

# A memory boot names its header in its own description

`frontend/src/modules/common/app/memory-boot-header.app.tsx` and its `MemoryBootHeader` go: what shows over the layout of
a boot that keeps nothing is the optional `Header` of the `MemoryBoot` that `appMemoryBoot` returns in
`frontend/src/lib/memory-boot.app.ts`. An app that filled the stub moves its component there and deletes the file.

## What & why

`MemoryBoot` in `frontend/src/lib/memory-boot.ts` gains `Header?: ComponentType`, and `MemoryBootLayout` in
`app-layout.tsx` renders it when the boot has one. The header belongs to the boot an app describes, which makes one
extension point fewer. `memory-boot.app.ts` loads before any store: the header and its imports reach no module that
reads `memoryBoot`, such as `ui-store.ts` or `user-store.ts`.

## Blast radius

Frontend; a filled copy still compiles, and its header no longer shows. An app with the unedited stub does nothing: the
stub leaves with the upgrade. tracy moves `DemoHeader`; raak and projectcampus have nothing to do. No database, lens or
`clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. tracy: in `appMemoryBoot` of `frontend/src/lib/memory-boot.app.ts`, add `Header: DemoHeader` to the demo's boot, importing it from `~/modules/demo/demo-header`.
2. tracy: delete `frontend/src/modules/common/app/memory-boot-header.app.tsx`.

## Verify

Open the about page's demo: its header and notice show over the layout, as before the upgrade.

```sh
git grep -n "MemoryBootHeader\|memory-boot-header" -- frontend   # no output
pnpm check
```
