---
breaking: false
clientCacheBump: false
grep: TableBarShell, TableFilterBar, useUrlSheet
---

# `TableBarShell` draws a wide search, and `useUrlSheet` answers the open value

`TableBarShell` takes `searchField`, `countKey` and `viewMenuRows`, and a filter without options leaves the search's
panel. `useUrlSheet` returns the search param's value and takes `options` as a function of it. A bar or a URL sheet of
the app's own that rebuilt one of these can use the template's.

## What & why

A list bar whose search fills the row was an app's own copy of the bar. `TableBarShell` draws it with
`searchField={{ wide: true }}`: the field holds the count, and `total` is `undefined` for a bar without one.
`searchField` also takes the field's `label`, its `isSearching` and an `onOpen`. `SearchFilters` carries `fold`. A group
whose `options` are empty is left out, heading and all. A sheet's title clips sideways alone, which shows an avatar
taller than its line whole.

## Blast radius

Frontend only. Nothing breaks: every new prop is optional. A group passed without options no longer shows its heading.
No database, lens or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. Replace a bar of the app's own whose search fills the row by `TableBarShell` with `searchField={{ wide: true }}`.
2. Drop a condition that left a filter group out while it had no options, and pass the group.
3. Read the open value from what `useUrlSheet` returns where a second `useSearch` read it.

## Verify

```sh
pnpm check
```
