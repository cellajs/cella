---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: ShortCount, withoutEndMarker, cell-ring, emptyContent, exportValue, onActivate, openEditor, onCellClick, TableBarShell, data-tooltip, size="cell"
---
<!-- review:unreviewed -->

# Tables: one click per cell, tooltips below, the last visit's rows while loading, and a focus ring on the control

`DataTable`, `NoRows` and `TagTable` require `resource`, the locale key of what the table lists. The hand-written `emptyContent` of "No <resource> yet" becomes `emptyIcon`. The rest is app code that can take a new template part: `ShortCount`, `DetailRows`, `useDraftUntilSaved`, `useSheetRowId`, `useKeptCount`, `actorColumn`, `productRefColumn` and `channelLastPostColumn`.

## What & why

A table's empty texts and accessible name now say what it lists. A promise returned from `onCellEdit` keeps the edited row on screen until the save settles. A focused control draws the ring itself; `cell-ring` is for one that fills its cell. A list that arrives whole has no end marker, and `DataTable` dims its rows for a new search. `useMembersColumns` takes `channel` in place of `entityType`, and members and submissions have a row menu.

One click does what a cell is for. A link or a single button fills its cell (`size="cell"`), and a name with a second control beside it stretches its link (`size="cell-cover"`). An editor opens on one click. A name that is a link opens its editor with F2 or `Rename` in the row menu alone: `editorOptions: { byCommand: true }` on the column and `editColumn` on the menu option. `onActivate` and the `openEditor` argument of `onCellClick` are gone.

A table has one tooltip, below the text. It shows what the cell leaves out: `data-tooltip-content`, or the text that is cut. `TooltipButton` uses it inside a table. A reason behind a value ("-", a capped number) is an `ExplainedValue`: a dotted underline with a card, which works on a phone.

A first load draws as many rows as the last visit had. A next page draws three rows at the end. `DimWhileRead` no longer blocks what it dims. `TableBarShell` lost `queryKey`, and with it the spinner in the search field.

## Blast radius

Every app table stops compiling until it has a `resource`. An app without tables of its own changes nothing. No database or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. Pass `resource="c:<entity>"` to each `DataTable`, and `emptyIcon` in place of an `emptyContent` that says "No <resource> yet".
2. Return the mutation's promise (`mutateAsync`) from an `onCellEdit` whose mutation does not write the cache at once.
3. Pass `retry` in a `paging` object built by hand, and drop `isFetching` tricks that hid the end marker.
4. Remove an `exportValue` that repeats the cell's text or number, and an outline or ring class that hid the cell's focus ring around a control.
5. A table row that opens a sheet passes `currentRowKey={useSheetRowId(prefix)}`.
6. The attachments module changed as the reference: `actorColumn`, `productRefColumn`, a header icon in place of an icon per cell, a thumbnail that is a link, and an edit hint for editors alone. Copy what your own product tables share.
7. tracy: delete `project-tabs/counts/short-count.tsx`, `project-tabs/without-end-marker.ts` and the `DetailRows` in `project-tabs/sheet-parts.tsx` for the template's, and the ring workaround in `project-tabs/service-badge.tsx`.
8. tracy: a `DataTable` dims itself. Take the `DimWhileRead` from around the tables in `performance-page.tsx`, `statements-view.tsx` and `usage-page.tsx`, or their rows show at a quarter. `projects-table.tsx` no longer passes a late column as `isNewSearch`.
9. raak: `primary-labels-card.tsx` edits through `useDraftUntilSaved(organization.setupConfig.primaryLabels, save)`. `board-search.tsx` reads its count through `useKeptCount`. The task and project tables take the three column helpers.
10. projectcampus: the role edits in the course, section and project tables return their promise, `channelLastPostColumn` takes the place of the app's own, and the submissions tables take `useSheetRowId` and `retry`.
11. edumaterials: `course-lms-link.tsx` shows its details with `DetailRows`.
12. Replace `onActivate` and `openEditor`: a column with `renderEditCell` opens on one click by itself. Give a name column that is a link `byCommand` and a `Rename` option.
13. Drop `queryKey` from a `TableBarShell`, and a `title` in a table cell that repeats the cell's text.
14. raak: `primary-labels-card.tsx` drops its `onCellClick`. `tasks-columns.tsx` takes `size="cell-cover"` for the summary link.
15. tracy: delete `project-tabs/counts/explained-value.tsx` for the template's `ExplainedValue`. `projects-columns.tsx` takes `size="cell-cover"` for the project link, and the trace link in `logs-columns.tsx` takes the table tooltip in place of its `title`: a tooltip below fits the last column.

## Verify

In each table, press Tab to a cell with a switch, checkbox or grip: one ring, around the control. Search for a word without results: the text names the resource. Edit a cell on a slow connection: the new value stays. Click at the edge of a name: the row opens. Reload a page with a table of four rows: four grey rows stand in for them.

```sh
pnpm check
```
