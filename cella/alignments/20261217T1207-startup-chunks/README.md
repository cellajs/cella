---
breaking: false
clientCacheBump: false
grep: featureLibraries, onDemandModules, bootYjsModules, bootDocsModules, editorSharedModules
---
<!-- review:unreviewed -->

# The start-up chunks come from Rolldown's `$initial` tag, and an app's own chunk group goes

`frontend/vite/code-splitting.ts` names the chunks of the code the entry loads at start-up and leaves every other module to Rolldown. A group an app added to the file goes, as the `otel` line tracy and projectcampus added: `vendor` takes a start-up package, and a package only a dynamic import reaches needs no group.

## What & why

The old rules named about thirty chunks by package and folder, and kept them in step with the import graph by hand. Rolldown's `$initial` tag marks the modules the entry loads at start-up, which those rules approximated. Tagged groups take them as `icons`, `base-ui`, `tanstack`, `react`, `zod`, `motion`, `monitoring`, `vendor` and `app`. Only `gleap` and `maps` keep a name for the rest: the service worker's `globIgnores` leaves them out of its precache by name.

## Blast radius

Frontend build only, and nothing breaks: an app that edited `code-splitting.ts` meets a conflict on upgrade. An app that never edited it is unaffected. No database, wire or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. Resolve the conflict in `frontend/vite/code-splitting.ts` to upstream's file without the app's own groups (tracy and projectcampus: `otel`).
2. A chunk the app's `globIgnores` in `frontend/vite.config.ts` names keeps a group of its own, untagged and after `app`.
3. Deploy with `@cellajs/cli` 0.19.1 or newer. The smoke check of an older one reads the page's first script alone, which every release now shares: a stale `index.html` passes.

## Verify

```sh
pnpm --filter frontend build
pnpm check
```
