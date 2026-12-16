---
breaking: true
clientCacheBump: false
caughtBy: tests
grep: noTailwindRawColors, useTailwindSortedClasses, useImportExtensions, noProcessGlobal, noEvolvingTypes, useEnumInitializers, noParameterAssign, useAsConstAssertion, useDefaultParameterLast, useSingleVarDeclarator, noRestrictedTypes, --unsafe
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, 26f3cd9b) -->

# Biome runs without a project scan

Biome's config drops the three rules that made every run scan the whole project, along with dead entries. Raw palette colors and relative imports without an extension in `shared/` move to `cella style` as `raw-color` and `import-extension`, and class order runs only in the gates (`pnpm lint:classes`). An app removes its own `biome.jsonc` entries and suppressions for the removed rules, and replaces palette colors that `raw-color` reports in its frontend sources.

## What & why

`useImportExtensions`, `useTailwindSortedClasses` and `noTailwindRawColors` each made Biome scan the project on every run. In the editor's Biome server, a scan cost about 340 MB instead of 25, and every config reload kept part of one. `lint:fix`, pre-commit and CI now run `biome check --write --error-on-warnings` without `--unsafe`. Three rules apply their fixes as `"fix": "safe"`. `raw-color` reads every class string, not only `className` attributes.

## Blast radius

Every app on the template's `biome.jsonc`. No database or cache change. A warn-level diagnostic now fails `pnpm check` and the commit, not only CI. An unsafe fix no longer applies itself: the check reports it. Palette colors outside `className`, in a class variable or a function's return, now fail `raw-color`.

## Run

No script: manual.

## Manual steps

1. In the app's `biome.jsonc`, remove its own overrides and settings for the rules in `grep`, such as an override that turns `noTailwindRawColors` off for a few files.
2. Remove `biome-ignore` comments for those rules. Biome reports a suppression that suppresses nothing, and `--error-on-warnings` fails on it.
3. Replace each palette color `pnpm cella style` reports under `raw-color` with a theme color, such as `bg-primary` or `text-muted-foreground`. An app has no exemptions of its own: a color the rule misreads is reported upstream.
4. Optional, for VS Code: add `"files.watcherExclude": { "**/.claude/worktrees/**": true, "**/.scratch/**": true }` to the user settings. A Biome config or ignore file there then reloads no Biome server.

## Verify

```sh
pnpm biome check --error-on-warnings
pnpm cella style
pnpm check
```
