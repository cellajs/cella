---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: SearchHistoryGroup, isHistoryEntry, HistoryEntry, resolveSearchInput, searchCollapsedTypes, toggleSearchCollapsed, DocsSearchScope
---
<!-- review:unreviewed -->

# App and docs search run on the list search's dialog, and recent searches keep their filters

`SearchHistoryGroup`, `HistoryEntry`, `isHistoryEntry`, `resolveSearchInput` and the navigation store's
`searchCollapsedTypes` with `toggleSearchCollapsed` are gone. `recentSearches` in the navigation and docs search stores
holds `RecentSearch` objects (`{ q, filters }`) where it held strings, and `saveRecentSearch` and `removeRecentSearch`
take one. `DocsSearchClient.search(term, filters)` returns `{ rows, total, counts }`, and `DocsSearchScope` is gone.

## What & why

`AppSearch` and `DocsSearch` render `SearchChipsDialog`, the body of the phone list search's dialog with a results
slot. A type or a docs filter is a chip, as in a list search, and a recent search runs again with its chips. The
numbered history list and its digit shortcut read as result counts and kept the docs scope out of the tab order.

## Blast radius

An app that forked `app-search.tsx`, `docs-search.tsx`, `navigation-store.ts` or the docs search engine, or reads
`recentSearches`. Each store migrates its stored words to searches without filters. An app that only opens the template's
searches is unaffected. No database, wire or cache change.

## Run

No script: manual.

## Manual steps

1. An app that forked `modules/navigation/app-search.tsx` takes the template's file and moves each fork edit into its
   `ResultRow` or its lists; a fork's channel types appear in the strip from `appConfig.channelEntityTypes`.
2. Code that reads `recentSearches` reads `recent.q` and `recent.filters`; code that saves one passes
   `{ q, filters }`, with no key for a filter left open.
3. A fork of `modules/docs/search/` takes the template's `engine.ts`, `client.ts`, `types.ts` and `docs-search.tsx`.
4. Delete uses of `SearchHistoryGroup`, `resolveSearchInput` and `searchCollapsedTypes`: the dialog shows the latest
   recent search, and a type is a filter row.

## Verify

```sh
! git grep -nE "SearchHistoryGroup|isHistoryEntry|resolveSearchInput|searchCollapsedTypes|DocsSearchScope" -- frontend/src
pnpm check
```
