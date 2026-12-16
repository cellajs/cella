---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: rdg-, --rdg-, onRowsChange, CheckboxColumn, breakpointOrder
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, 6bd002df) -->

# The data grid saves one edited row, its checkbox column is a function, and its classes start with `dg`

A table saves an edit through `onCellEdit(row, { columnKey, rowIdx })` where it took `onRowsChange(rows, { indexes, column })`, a column list holds `checkboxColumn()` where it held `CheckboxColumn`, and a cell renderer reads the active cell where it read the selected one. Grid classes and CSS variables start with `dg` where they started with `rdg`. A table bar takes one `viewMenu` prop, and a tree table builds its rows with `useTreeRows(items, options)` and `expandToggleColumn()`.

## What & why

The grid kept one state for the focused cell and the editor, and spread a row edit over the whole row array. Rows are selectable only while the checkbox column shows: no `aria-selected` and no Shift+Space at xs or in a table without it. Grid tooltips open after 300 ms, take the shared tooltip look and hide below `sm`. Class names in strings (`rdg-cell`, `--rdg-row-height`) are what the compiler misses.

## Blast radius

An app with its own tables, column lists, cell renderers, tree tables or table bars, and an app that forked `data-table.tsx`, `view-menu.tsx` or `use-tree-rows.ts`. No database or cache change.

## Run

No script: manual.

## Manual steps

1. A column list's `CheckboxColumn,` is `checkboxColumn(),` from `~/modules/common/data-grid/checkbox-column`; a call outside a typed array literal, such as a conditional spread, names the row: `checkboxColumn<Row>()`.
2. `onRowsChange={(rows, { indexes, column }) => ...}` is `onCellEdit={(row, { columnKey, rowIdx }) => ...}`: save the one row, and where the app keeps the rows array write `rows.with(rowIdx, row)`. `RowsChangeData` is `CellEdit`.
3. In `onCellClick`, `args.selectCell(true)` is `args.openEditor()`, and the event is a plain `React.MouseEvent<HTMLDivElement>`: `CellMouseEvent` and `preventGridDefault` are gone.
4. A custom row or cell renderer reads `activeCellIdx`, `activeCellEditor`, `isCellActive`, `activateCell` and `updateRow(row, { columnKey, rowIdx })` where it read `selectedCellIdx`, `selectedCellEditor`, `isCellSelected`, `selectCell` and `onRowChange(column, rowIdx, row)`; `SelectCellOptions` is `ActivateCellOptions` with `openEditor` for `enableEditor`. `Cell` takes only `ref` and `className` of the div props.
5. A column whose editor opens outside the grid sets `onActivate: (row, cellRef) => ...` where it set `editorOptions: externalEditorOptions` with a `renderEditCell` of `RenderExternalEditor`; `openDescriptionSheetFromCell(id, cell)` is `openDescriptionSheet(id, cellRef)`.
6. A `ColumnMergeRule` drops `side`, `order` and `className`: a merged column sits left of its host's content. `TileSide` is gone.
7. `DataGrid` takes `renderRow` where it took `renderers={{ renderRow }}` and a number for `rowHeight`; `rowKeyGetter` returns a string, `DataGridProps` takes one type parameter, and `renderers.renderCell`, `renderers.noRowsFallback` and the `aria-*` props are gone.
8. `estimateWrappedLines(textLength, width)` and `computeWrapTextRowHeight` take no padding or line height, and `scrollIntoView` takes no `behavior`.
9. Rename the grid classes and variables in the app's own styles and columns: `rdg-*` to `dg-*` and `--rdg-*` to `--dg-*`, such as `in-[.dg-cell]` and `h-(--dg-row-height)`.
10. `TableBarShell` takes `viewMenu={x}` where it took `columnState={x}`, and `sort`, `export`, `viewMenuLead`, `viewValue`, `viewHighlight` and `viewMenuRows` are `viewMenu.sort`, `.export`, `.lead`, `.value`, `.highlight` and `.children`.
11. A tree table: `useTreeRows<T>({ rowHeight, maxDepth, mutate })` with `tree.buildRows(items)` is `useTreeRows(items, { maxDepth, mutate })` with `tree.rows`, `rowHeight` goes on the table, and `tree.onStep`, `tree.onShift`, `tree.gridProps` and `tree.position(i)` (was `siblingPosition(rows, i)`) drop the rows argument.
12. A tree table's `<TreeProvider value={tree.context}>` and `ExpandToggleColumn` are the column `expandToggleColumn({ onToggle: tree.onToggle, rowHeight, maxDepth })`; `treeRowAttributes` is exported, so a fork that exported it drops its marker.
13. An app that forked `data-table.tsx` takes the template's file and re-applies its own lines: the tooltip is `<GridTooltip grid={gridElement} />` from `data-table/grid-tooltip` (was `useTableTooltip`), the edit status (`EditStatusContext`, `useEditStatus`, `RenderEditStatus`) is gone, and a `// fork:` line for `renderRow` goes.
14. A fork of `view-menu.tsx` reads `isBreakpointWithin(breakpoint, min, max)` from `~/hooks/use-breakpoints` where it compared `breakpointOrder` values.

## Verify

```sh
! git grep -nE "rdg-|onRowsChange|CheckboxColumn|breakpointOrder" -- frontend/src
pnpm check
```
