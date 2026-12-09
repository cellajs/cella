---
breaking: false
clientCacheBump: false
grep: TableFilterBar, useUrlSheet
---

# A filter without options leaves the search's panel, and `useUrlSheet` answers the open value

A filter without options leaves the search's panel, and `useUrlSheet` returns the search param's value and takes
`options` as a function of it. A bar whose search fills the row composes `TableFilterBar` with `wideSearch` around a
`SearchChipsField` with `isCountInField`. A URL sheet of the app's own that read the open value twice can use the
template's.

## What & why

`SearchFilters` carries `fold`. A group whose `options` are empty is left out, heading and all. `TableBarShell` keeps
one search width, so a wide search stays a composition of the app's own. A sheet's title clips sideways alone, which
shows an avatar taller than its line whole.

## Blast radius

Frontend only. Nothing breaks: every new prop is optional. A group passed without options no longer shows its heading.
No database, lens or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. Drop a condition that left a filter group out while it had no options, and pass the group.
2. Read the open value from what `useUrlSheet` returns where a second `useSearch` read it.

## Verify

```sh
pnpm check
```
