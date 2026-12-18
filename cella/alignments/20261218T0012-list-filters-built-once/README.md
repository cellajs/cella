---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: tableBarFilters, useRowSelection, barFilters
---
<!-- review:unreviewed -->

# A list builds its filters once

`TableBarShell` takes one `filters` prop, and `useRowSelection` takes the filters' `filterKey`. Call `tableBarFilters` in the component that holds the search, and hand its result to the bar, the table or grid, and the selection.

## What & why

Each list answered "is a filter set" twice, in its bar and again in its table, and the two could disagree. `tableBarFilters` now returns a `TableBarFilters` with a `filterKey`, and takes no `clearSelection`. `useRowSelection(rows, filterKey)` drops the selection when a filter value changes, by any route. `BaseTableBarProps`, `EntityGridBar`, `OperationsBar` and `PagesTableBar` take `filters`. `BaseEntityGrid` shows its empty states through `NoRows`. Attachment's `useColumns` returns its column state.

## Blast radius

Apps with a list, table bar or grid of their own. A filtered grid without rows now reads "No results found", as a table does. No wire shape or database change.

## Run

No script: manual.

## Manual steps

1. In each list component: `const filters = tableBarFilters({ searchVars: search, setSearch, reset })`, with every filter of the list in `reset`.
2. Pass `filters` to the bar, and `filters.isFiltered` and `filters.onResetFilters` to `DataTable` or `BaseEntityGrid`. Remove the hand-written `isFiltered`.
3. Call `useRowSelection(rows, filters.filterKey)`.
4. In the bar, replace `{...barFilters}` with `filters={filters}`, and remove `clearSelection()` from filter handlers. Keep it for delete and close.
5. A grid with a `roleFilter` puts `role: undefined` in its `reset`.

## Verify

```sh
grep -rn "barFilters\|isFiltered: !!\|isFiltered={!!" frontend/src   # 0
pnpm check
```
