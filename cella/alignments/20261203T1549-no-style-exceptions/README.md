---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: styleExceptions, StyleExceptions, markerClasses
---

# An app has no style exceptions

Delete `shared/config/style-exceptions.ts`: `@cellajs/cli` no longer reads it or exports its `StyleExceptions` type.
The style check now covers what the apps listed there, and a finding the file hid is fixed in the app's code.

## What & why

`cella style` reads the app's own files: the workspace packages, the root files and the dot-folders, without generated
output (a `gen` folder or a `.gen.` file name). The source-control term reads a script's comments alone and skips
`# fork:` lines in YAML, Dockerfiles, ignore and env files. `rich-gradient`, `rich-veil-gradient`,
`rich-veil-background` and `dark-gradient` are template hooks. Together these cover every entry the apps listed, and
entries in the file outlived their reason.

## Blast radius

Every app that kept `shared/config/style-exceptions.ts`: its typecheck fails on the removed type until the file goes.
An app whose generated output has no `gen` in its path renames it. No lens, database or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. `git rm shared/config/style-exceptions.ts`, and `shared/config/vocabulary-allowlist.ts` where it is still there.
2. Run `pnpm cella style`. A finding in a file a generator writes: give the output a `.gen.` name in the generator and its importers (raak: `shared/json/lucide-icon-names.json` and `lucide-icon-nodes.json`, from `frontend/scripts/generate-lucide-icons.ts`).
3. A class reported as compiling to nothing was a marker the app kept: remove it from the markup, or give it a rule in the app's stylesheet.
4. Any other finding: fix the code, or report the rule's misreading to cella-cli.

## Verify

```sh
pnpm cella style
pnpm check
```
