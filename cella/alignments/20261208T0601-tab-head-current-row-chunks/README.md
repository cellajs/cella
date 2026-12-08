---
breaking: false
clientCacheBump: false
grep: resolvedLanguage, hasNextPage
---

# A tab's title, a table's current row and `chunks` have template helpers

`tabHead` builds a tab route's `head` from its `navTab` label, `DataTable` marks the row `currentRowKey` names,
`chunks` in `shared/utils/chunks` splits a list, and `useSearchParams` holds a boolean. A copy of one of these in the
app's own code can give way.

## What & why

Each tab route spelled its title from the label its `staticData` already holds, an app marked a table's open row with
CSS of its own, and eight files sliced a list in a loop. `DataTable.hasNextPage` is optional for a table that holds its
whole list. Eight formatters read `i18n.language`, the language the interface is drawn in. `CodeCopyButton` takes
`tabIndex` and `className`, and `PageHeader` needs no `canUpdate`.

## Blast radius

Frontend and shared. Nothing breaks. A table that passes `currentRowKey` draws that row on the accent fill with a mark
of `--indicator` on its start edge. No database, lens or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. A tab route's `head` becomes `tabHead(match)`, with the page's name as second argument under a channel.
2. A table beside a sheet passes the open row's key as `currentRowKey`, and its own row class goes.
3. A loop that slices a list becomes `for (const chunk of chunks(rows, size))`.
4. `hasNextPage={false}` on a `DataTable` goes.
5. A formatter that reads `i18n.resolvedLanguage` reads `i18n.language`.

## Verify

```sh
pnpm check
```
