---
breaking: true
clientCacheBump: false
caughtBy: compiler
---
<!-- review:unreviewed -->

# A table keeps its selection through a filter and passes it whole as `selection`

`useRowSelection(rows)` takes no `filterKey`, and `TableBarFilters` has none. `DataTable` and `DataGrid` take one
`selection` (`GridSelection`) in place of `selectedRows` and `onSelectedRowsChange`. `BaseTableBarProps` take `selection`
(`RowSelection`) in place of `selected` and `clearSelection`: a bar reads `selection.rows` and `selection.clear`, and
passes `selection` to `TableBarShell` with its buttons in `selectionActions`.

## What & why

A selection lasts while its table is mounted: a search or a filter chip no longer ends it, so a person gathers rows
across several searches, such as the tenants of one newsletter. A selected row reads from the list while the list holds
it and keeps its last copy while a filter hides it. The header checkbox and select-all act on the rows in view. A table
keyed by its channel still starts empty in another channel.

## Blast radius

Breaking for every app: an app's own table or bar on `useRowSelection`, `BaseTableBarProps` or the `DataTable`
selection props fails the type check until it follows. No schema, API or cache change.

## Run

No script: manual.

## Manual steps

1. In an app's own table, replace the `useRowSelection(rows, filters.filterKey)` destructure with `const selection = useRowSelection(rows)`, and pass `selection` to its bar and its `DataTable`.
2. In an app's own bar, read `selection.rows` where it read `selected` and `selection.clear` where it read `clearSelection`, and pass `selection={selection}` and `selectionActions` to `TableBarShell`.
3. A table that keeps its own selection state moves to `useRowSelection`. A rule on which rows go together wraps `onChange` (`{ ...selection, onChange: (rowKeys) => selection.onChange(allowed(rowKeys)) }`) and reads a hidden row from `selection.rows`.
4. A selection that ends with a scope, such as a tab that picks the table's channel, keys the table by that scope; an effect that clears it when a filter changes goes.

## Verify

```sh
pnpm check
```
