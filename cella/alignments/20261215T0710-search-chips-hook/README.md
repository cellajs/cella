---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: useChipPicking, WordEdit, saveWordEdit, applyOption
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, cd1f65c1) -->

# The search chip layouts read one hook, and word edits are gone

The inline and phone chip layouts read `useSearchChips({ value, onSearch, onReset, onSearchEnd, chips, groups, syntax })` from `~/modules/common/search/use-search-chips` where they read `useChipPicking(chips, groups)` beside `useSearchWords`, and `applyOption` is `apply(selection)`. `WordEdit`, the `wordEdit` option of `useSearchWords` and `saveWordEdit` are gone: pressing a word chip takes the word back into the field. `SearchSelection` and `HistoryEntry` name their variant in `type` where they used `kind`.

## What & why

Both layouts repeated the picking, Backspace and apply logic around two hooks. One hook now holds it, and a fork edits that one file. On a phone, `onSearchEnd` fires when the search dialog's close animation ends, not one render after the close: the compiler does not find that.

## Blast radius

An app that forked `inline-search-chips.tsx`, `phone-search-chips.tsx`, `use-chip-picking.ts` or `use-search-words.ts`, or reads a selection's `kind`. An app that only renders the template's search fields is unaffected. No database or cache change.

## Run

No script: manual.

## Manual steps

1. An app that forked `inline-search-chips.tsx` or `phone-search-chips.tsx` takes the template's files in `modules/common/search/` and moves each fork edit into `use-search-chips.ts`.
2. A fork edit to what a pick does goes in `useSearchChips`'s `apply`: a recent search in its `recent` branch, an option in its option branch.
3. A fork edit to the chip list, such as dropping chips while words are typed, maps the `chips` prop once after `useSearchWords` in `useSearchChips`, which returns the result as `chips` for both chip rows and uses it for the picked chip and Backspace.
4. A fork edit in `types.ts`, `use-search-words.ts` or a layout's class names stays where it is; a fork of `use-search-words.ts` takes the removal of `WordEdit`, `wordEdit` and `saveWordEdit`.
5. `selection.kind` of a `SearchSelection` or a `HistoryEntry` is `selection.type`.
6. Delete the fork of `use-chip-picking.ts` once its edits live in `use-search-chips.ts`.

## Verify

```sh
! git grep -nE "useChipPicking|WordEdit|saveWordEdit|applyOption" -- frontend/src
pnpm check
```
