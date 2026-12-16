---
breaking: true
clientCacheBump: false
caughtBy: compiler
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, b235289c) -->

# The bundle format loses its manifest reader, the file variant and the generated README

An app's own bundle code follows the renames and removals in `shared/src/bundle`: `readManifest` is gone,
`blocksToMarkdown` takes its file resolver as the second argument, `finishBundle` and `planVolumes` take every
argument, `shared/bundle/csv` is `shared/bundle/tables`, a file entry has no `variant`, and
`liveBundlesPerCreator` lives in the backend's bundle module.

## What & why

No template code read a manifest back, passed a file variant or left out an argument that only tests left out. The
README of a zip restated `manifest.json` in English only: it is one fixed text now, `bundleReadme`. The volume planner
never read `browserZipEntries` and `browserMemoryBytes`: they are constants of their own. A line of
`data/files.jsonl` has no `variant`, which makes the manifest version 3.

## Blast radius

App code that imports one of these names fails the typecheck. The body of `startBundleVolume` loses the optional
`variant` of a file. No database, lens or cache change. An app without bundle sections, export definitions or tests
of its own is unaffected.

## Run

No script: manual.

## Manual steps

1. A reader of `manifest.json` in app code or tests parses it itself: `JSON.parse(text) as BundleManifest`, after its own check of `format` and `version`.
2. `blocksToMarkdown(blocks, { resolveFile })` becomes `blocksToMarkdown(blocks, resolveFile)`.
3. `finishBundle(entries, content)` passes `bundleLimits` as the third argument, and `planVolumes` passes its limits and the texts of volume 1, `[]` for none.
4. An import from `shared/bundle/csv` reads `shared/bundle/tables`.
5. `bundleLimits.browserZipEntries` and `bundleLimits.browserMemoryBytes` become the imports `browserZipEntries` and `browserMemoryBytes` from `shared/bundle/limits`.
6. A section's `file(attachmentId, variant)` call drops the variant, and a reader of `data/files.jsonl` drops the field.
7. `liveBundlesPerCreator` is imported from `#/modules/bundle/operations/create-bundle`.

## Verify

```sh
pnpm check
pnpm --filter shared test src/bundle
pnpm --filter frontend test src/modules/bundle
```
