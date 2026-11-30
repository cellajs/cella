---
breaking: false
clientCacheBump: false
grep: ON_DEMAND_APP, on-demand
---

# A module's `on-demand/` folder stays out of its boot chunk

An app that edited the chunk rules in `frontend/vite.config.ts` to keep a module's lazy files out of its `m-<module>`
chunk moves those files into the module's `on-demand/` folder and reverts `vite.config.ts`.

## What & why

`ON_DEMAND_APP` matches a file under `src/modules/<module>/on-demand/`, so the per-module group leaves it out of
`m-<module>`, which loads at boot with the module file. The on-demand group leaves it to Rolldown's own split: each
dynamic import into the folder forms a lazy chunk.

## Blast radius

Not breaking: no template module has such a folder, and the build's chunks are unchanged. An app module with a folder
named `on-demand` already sees its files leave the module's chunk. No lens, database or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. Optional. Move the module's files that only a dynamic import reaches into `src/modules/<module>/on-demand/`, update their imports, and revert the app's rule in `frontend/vite.config.ts`.
2. Optional. Check that no file outside the folder imports one inside it statically: such a file stays in the boot chunk with its importer.

## Verify

```sh
pnpm check
pnpm --filter frontend build
```
