---
breaking: false
clientCacheBump: false
grep: cella-tools
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, 027f360b) -->

# The package in cella/ is named cella-ops

An app sets `"name": "cella-ops"` in `cella/package.json`, a field the upgrade does not merge, and replaces
`--filter cella-tools` in its own scripts and workflows with `--filter ./cella`.

## What & why

The workspace package in `cella/` was `cella-tools`, and `tool` names a UI placement in this codebase. It is
`cella-ops` now. CI and AGENTS.md select it by its folder: `--filter {./cella}...` in `.github/workflows/ci.yml` and
`pnpm --filter ./cella test`, which work under either name.

## Blast radius

Not breaking: the template's commands no longer name the package. An app's own `--filter cella-tools` matches
nothing once the app renames the package, and pnpm reports no error for a filter without a match.

## Run

No script: manual.

## Manual steps

1. Set `"name": "cella-ops"` in `cella/package.json`.
2. Replace `--filter cella-tools` in the app's own scripts and workflows with `--filter ./cella`.

## Verify

```sh
pnpm --filter ./cella test
pnpm check
```
