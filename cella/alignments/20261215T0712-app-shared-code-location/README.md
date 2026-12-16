---
breaking: false
clientCacheBump: false
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, fd98f5d1) -->

# An app's own shared components live in a module of the app's

`modules/common/` holds what the template's modules share. An app's own component that several of its modules share goes in a module of its own, registered with `defineFrontendModule` and `maintainer: 'app'`, not in `modules/common/`. An app's own hook or helper may sit in `hooks/` or `utils/` under a plain name. Move such files when it suits the app.

## What & why

This upgrade moved and split folders in `modules/common/`, and an app file inside one of them moved with it or sat beside template files it does not belong to. In a module of the app's own, a template change never moves it, and its module states who maintains it. AGENTS.md states the rule under "Where a file lives".

## Blast radius

Not breaking. An app that keeps its own files in `modules/common/` (product cards, document views, charts, board parts) keeps working; moving them only re-points imports.

## Run

No script: manual.

## Manual steps

1. Pick a module name for the app's shared parts, such as `modules/<app-subject>/`, with a `<name>-module.ts` that calls `defineFrontendModule` with `maintainer: 'app'`.
2. `git mv` each app-owned file from `modules/common/` into it, and re-point its imports (`git grep -l "modules/common/<file>" -- frontend/src`).

## Verify

```sh
pnpm check
```
