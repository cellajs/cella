---
breaking: false
clientCacheBump: false
grep: SearchSyntax, WordLook, WordChip, FilterChip, SearchOptionRow, useSearchWords, wordSeparators
---

# A list can hand the search field its own word syntax and classes

An app that edited the files in `frontend/src/modules/common/search-chips/` to split or draw its search words, to
shape its filters' values or to put headings beside them passes `syntax`, `className`, `labelClassName`,
`optionClassName` and `headingsBeside` and reverts those files. A typed suggestion now names its filter.

## What & why

`SearchFilters.syntax` takes `split`, a text's words as the list's search reads them, and `describe`, a word's
`WordLook`: `label`, `isExcluded` (struck through, named excluded to assistive technology) and an `end` node.
`SearchChip.className`, `SearchOption.labelClassName` and `SearchOptionGroup.optionClassName` merge after the
template's classes. `headingsBeside` sets each heading beside its values from `sm` up. A typed suggestion names its
filter unless the filter has a `matchIcon`.

## Blast radius

Not breaking: every member is optional and no template list passes one. Every list shows its filter's name after a
typed suggestion, muted. No lens, database or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. Optional. Move an app's own word split and chip look into a `syntax` returned with the list's `SearchFilters`, and revert its edits of `use-search-words.ts`, `search-chip-items.tsx`, `inline-search-chips.tsx` and `phone-search-chips.tsx`.
2. A `split` keeps a trailing `''` when the text ends between words, as `String.split` does: without it the last word stays in the input.
3. An `end` that opens something on a press sets `pointer-events-auto`, as the closed phone field passes presses through its chips.
4. Move an app's classes for a filter's values into `optionClassName`, for a label into `labelClassName` and for a chip in the field into the chip's `className`, and revert its edits of `search-options.tsx` and `search-chip-items.tsx`. Pass plain Tailwind classes: `cn` drops the template class each one overrides, which it cannot do for an `@utility`.
5. A class for a chosen value only goes behind `aria-selected:`, for one not chosen behind `not-aria-selected:`.
6. A field that puts its headings beside its values passes `headingsBeside` to `SearchChipsField`.

## Verify

```sh
pnpm check
```
