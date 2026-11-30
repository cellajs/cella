---
breaking: false
clientCacheBump: false
grep: findMatchRanges, trimAroundMatch, foldWithOffsets, MatchScope, useMatchScope
---

# A match scope can paint with the fold its terms were folded with

An app whose search terms come from a store that folds text its own way, and that edited
`shared/src/utils/text-match.ts`, `match-scope.tsx` or `highlight-text.tsx` to paint with that fold, passes `fold`
to `MatchScope` and as the last argument of `findMatchRanges` and `trimAroundMatch`, and reverts those files.

## What & why

`findMatchRanges(text, terms, fold)` and `trimAroundMatch(text, terms, length, fold)` take a `TextFold`, `foldText`
by default, applied one code point at a time. `MatchScope` takes `fold` beside its terms. `useMatchRanges(text)`
finds the scope's terms with the scope's fold for `HighlightText`, `MatchReason` and `MiddleCut`, and
`useMatchHighlight` reads it through `useMatchFold`.

## Blast radius

Not breaking: every new argument is optional and defaults to `foldText`, so every list paints as before.
`useMatchScope` still returns the terms alone. No lens, database or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. Optional. Pass the store's fold to the `MatchScope` around its rows and to each `trimAroundMatch` call that cuts their text, and revert the app's edits of `text-match.ts`, `match-scope.tsx` and `highlight-text.tsx`.
2. An app painter that called `findMatchRanges(text, useMatchScope())` calls `useMatchRanges(text)`, so it follows the scope's fold.

## Verify

```sh
pnpm check
```
