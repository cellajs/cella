---
breaking: false
clientCacheBump: false
grep: SearchSyntax, WordLook, WordChip, useSearchWords, wordSeparators
---

# A list can hand the search field its own word syntax

An app that edited `use-search-words.ts`, `search-chip-items.tsx` or the two fields in
`frontend/src/modules/common/search-chips/` to split or draw its search words its own way passes a `syntax` in its
`SearchFilters` and reverts those files. A typed suggestion now names its filter.

## What & why

`SearchFilters.syntax` takes `split`, the words of a text as the list's search reads them, and `describe`, a word's
`WordLook`: its `label`, `isExcluded` (struck through, and named excluded to assistive technology) and an `end`
node after the label. Without it, words split on spaces and commas and show as typed. Among the typed suggestions, a
value names its filter unless the filter has a `matchIcon`.

## Blast radius

Not breaking: `syntax` is optional and no template list passes one. Every list shows its filter's name after a typed
suggestion, muted. No lens, database or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. Optional. Move an app's own word split and chip look into a `syntax` returned with the list's `SearchFilters`, and revert the app's edits of `use-search-words.ts`, `search-chip-items.tsx`, `inline-search-chips.tsx` and `phone-search-chips.tsx`.
2. A `split` keeps a trailing `''` when the text ends between words, as `String.split` does: without it the last word stays in the input.
3. An `end` that opens something on a press sets `pointer-events-auto`, as the closed phone field passes presses through its chips.

## Verify

```sh
pnpm check
```
