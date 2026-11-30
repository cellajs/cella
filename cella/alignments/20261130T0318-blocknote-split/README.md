---
breaking: true
clientCacheBump: false
caughtBy: compiler
roots: frontend/src
---

# The Yjs connection layer and the collaborative description leave `common/blocknote`

App code that imports a Yjs or description file from `~/modules/common/blocknote/` imports it from
`~/modules/common/yjs/` or `~/modules/common/description/`. The codemod rewrites every quoted path (imports, `import()`,
`vi.mock`) by the map below; a path of a file that stays with the editor is left as it is.

## What & why

`common/blocknote/` held three things: the editor, the Yjs connection layer and the collaborative description that joins
them. Each now has its own folder, so a reader finds the relay client apart from the editor's blocks and menus.

| Old file under `common/blocknote/` | New folder under `common/` |
|---|---|
| `yjs-store`, `yjs-connections`, `yjs-http`, `yjs-tab-channel`, `ydoc-label`, `storage-warning`, `unsaveable-notices`, `parked-notices-on-boot`, `query` | `yjs/` |
| `hooks/use-yjs-token` | `yjs/use-yjs-token` |
| `collaborative-blocknote`, `lazy-collaborative-blocknote`, `use-in-place-description`, `description-layers`, `description-updater`, `description-derivation`, `yjs-owned-fields` | `description/` |

## Blast radius

Every app with an entity that has a description: its `query.ts` imports `registerDescriptionColumns` and its sheets the
collaborative editor by the old paths, which the compiler flags. The chunk rules in `frontend/vite.config.ts` name the
new folders and the build's chunks stay as they were. No wire, cache or schema change.

## Run

```sh
pnpm cella align run 20261130T0318-blocknote-split                          # report only
pnpm cella align run 20261130T0318-blocknote-split -- rewrite frontend/src   # apply
```

## Manual steps

1. An app that keeps its own copy of a moved file (changed or pinned) moves it to its new folder and updates its path in `cella/cella.config.ts`.
2. An app that edited the chunk rules in `frontend/vite.config.ts` takes the template's `ON_DEMAND_APP`, `YJS_REGISTRY` and `yjs-app` rules, which name `common/yjs/` and `common/description/`.

## Verify

```sh
pnpm cella align run 20261130T0318-blocknote-split   # prints 0 imports to rewrite
pnpm check
pnpm --filter frontend build
```
