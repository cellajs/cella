---
breaking: false
clientCacheBump: false
grep: customSlashIndexedItems
---

# The slash menu's order comes from `slash-menu.app.ts`

`custom-slash-menu/slash-menu.tsx` reads `arrangeSlashItems` from the new pinned
`custom-slash-menu/slash-menu.app.ts`, which receives the items the editor allows and returns `indexed` (on the digit
keys) and `rest`. The stub keeps the template's order; an app that wants another fills its copy.

## What & why

`customSlashIndexedItems` is gone: the digit-key order and what follows were fixed in the template. The menu list is
now one component type for the life of the menu, with its counts in context, and `BlockNote` filters
`allowedBlockTypes` on a boolean, not on `media`: a task patch while the menu was open remounted the list and
scrolled it to the top.

## Blast radius

None for an app that never edited `slash-menu.tsx`: the stub reproduces the old order. An app that changed
`customSlashIndexedItems` moves that order into `slash-menu.app.ts`. No lens, database or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. An app that edited `customSlashIndexedItems` in `slash-menu.tsx` takes the template's file and returns its order from `arrangeSlashItems` in `slash-menu.app.ts`.

## Verify

```sh
pnpm check
```

Open an editor, type `/`, scroll the menu down and leave it open while the document's entity changes in another tab:
the menu keeps its scroll position.
