---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: arrangeSlashItems, SlashMenuArrangement
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, 5c4bc5e6) -->

# The slash menu orders itself, with one Files item

`frontend/src/modules/common/blocknote/custom-slash-menu/slash-menu.app.ts` and its `arrangeSlashItems` go: `slash-menu.tsx`
orders the menu itself. An editor that allows `file` shows one Files item in place of its image, video, audio and file
items. An app that filled the stub deletes its copy and keeps any other order as a `// fork:` edit of `slash-menu.tsx`.

## What & why

Only raak filled the stub, and a hook only one app fills grows the template per fork. `slash-menu.tsx` puts on the digit
keys the Files item, or the image, video and audio items in an editor without `file`, then `bullet_list`,
`numbered_list`, `checklistItem` and `notify`; the other items follow in BlockNote's order. The Files item is the `file`
item with the media words in its `aliases`, and opens the upload dialog for any file. `SlashMenuArrangement` is gone.

## Blast radius

Frontend; a filled copy still compiles. An unedited stub leaves with the upgrade. raak loses its heading titles, its
dropped Paragraph and Heading 1 and its digit order unless a `// fork:` edit keeps them. Editors that allow `file` show
one Files item. No database, lens or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. raak: delete `frontend/src/modules/common/blocknote/custom-slash-menu/slash-menu.app.ts`.
2. raak: to keep its titles, dropped items or digit order, change `orderSlashItems` in its copy of `slash-menu.tsx` in a `// fork:` edit.

## Verify

In an editor that allows files, such as an organization's welcome text, type `/`: the digit keys start with one Files
item, `/photo` finds it, and choosing it opens the upload dialog. The newsletter form, which excludes `file`, keeps its
Image item.

```sh
git grep -n "arrangeSlashItems\|SlashMenuArrangement" -- frontend   # no output
pnpm check
```
