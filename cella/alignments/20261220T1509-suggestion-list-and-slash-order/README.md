---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: SuggestionMenu.Item, SuggestionMenu.Root
---
<!-- review:unreviewed -->

# The slash and mention menus draw their own rows, and the slash menu has a new digit order

`slash-menu.tsx` and `mention-menu.tsx` render `SuggestionList` and `SuggestionRow` from the new
`frontend/src/modules/common/blocknote/menus/suggestion-list.tsx` in place of BlockNote's `SuggestionMenu.Root` and
`SuggestionMenu.Item`, and `orderSlashItems` puts `leadKeys`, the files and the toggle list on the digit keys, then
`trailKeys`. An app with a suggestion menu of its own renders the same two parts, and a `// fork:` edit of the order
keeps only what still differs.

## What & why

BlockNote's row drew digits and its own shortcuts in badges, had 28 px rows and no edge: its classes work only where
the app's source names them too. The list is ours again, in the dropdown menu's look with 36 px rows, and the side
menu's rows are 36 px too. A slash item's digit is its `digit` field, never BlockNote's `badge`. Digit keys: todos,
bullet list, numbered list, code block, notify, files, toggle list.

## Blast radius

Frontend only. Every editor's slash menu changes its digit order and its look. An app's own menu that renders
`Components.SuggestionMenu.Item` keeps working in BlockNote's look. raak's `// fork:` order conflicts on upgrade. No
database or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. raak: in `slash-menu.tsx` take the template's `leadKeys` and `orderSlashItems`, and keep as `// fork:` edits only its `trailKeys` and its heading titles.
2. An app's own suggestion menu: render `SuggestionList` and `SuggestionRow`, and drop `size: 'small'` from its items.

## Verify

Type `/` in an editor: a bordered list with 36 px rows, digits as muted text and one divider under the last digit
row, and a digit key picks its row. A block's side menu has 36 px rows.

```sh
git grep -n "SuggestionMenu\.\(Item\|Root\)" -- frontend/src   # no output
pnpm check
```
