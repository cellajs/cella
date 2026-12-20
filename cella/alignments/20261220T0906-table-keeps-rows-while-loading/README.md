---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: TableBarShell, isSearching, useListQueryTotal
---
<!-- review:unreviewed -->

# A table keeps its rows while a new search loads, and its bar spins for its own query

An app's own bar on `TableBarShell` passes `queryKey` beside `total` for a list the server filters, or its search
field never spins. `searchField.isSearching` is gone. An app table that switches between two queries, as the
attachments table does, gives the second one `placeholderData: undefined`.

## What & why

`DataTable` keeps the rows it showed until a new search, filter or sort answers: pending rows show only on a first
load. The search field spins while the bar's own query waits under a kept count, and `SearchSpinner` swaps its icon
only after the spinner delay. The count keeps its wording with the number it keeps. Searching was a flash of
pending rows and a banner that closed and reopened.

## Blast radius

Breaking for an app with its own bar on `TableBarShell`: without `queryKey` its search field shows no spinner, and the
compiler says nothing. An app that set `searchField.isSearching` gets a type error. No schema, API or cache change.

## Run

No script: manual.

## Manual steps

1. In each app bar that reads `useListQueryTotal(queryKey)`, pass `queryKey` to `TableBarShell` beside `total`.
2. Drop `isSearching` from a `searchField` passed to `TableBarShell`.
3. In an app table that enables a second `useInfiniteRows` query only while filtered, pass `placeholderData: undefined` to it.
4. Drop a banner condition on a bar's `total` that should stay through a search: show it from the first answer with rows, as `attachments-bar.tsx` does.

## Verify

```sh
pnpm check
```

Then type in an app table's search with the network throttled: the rows stay until the answer, and the magnifier turns into a spinner after 300 ms.
