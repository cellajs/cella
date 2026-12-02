---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: tableWriter, table-writer.app, TableWriterSetting, BundleTableWriter, csvTableWriter
---

# An export writes its tables as CSV, with no table writer hook

Delete the app's `frontend/src/modules/bundle/table-writer.app.ts` and each mock of it in the app's own tests. The export
writes a section's `table` as a CSV file itself; `TableWriterSetting`, `BundleTableWriter`, `BundleTable`,
`BundleTableFile` and `csvTableWriter` are gone.

## What & why

The hook returned text entries only, which no workbook fits, and no app filled it. `rowsBundleEntries` now writes
`<name>.csv` for each section with rows, through `spreadsheetCsv` and `csvValue` (`shared/bundle/csv`). A section still
declares `table` with typed `cells` (`BundleTableCell`, `tableDate`). The manifest loses its optional `sheet`, which no
export wrote.

## Blast radius

Every app: the stub is pinned by its name, so the app's copy stays after the upgrade and no longer compiles. An app
that had set a writer of its own loses that format. No database or wire change, and a zip holds the same files.

## Run

No script: manual.

## Manual steps

1. Delete `frontend/src/modules/bundle/table-writer.app.ts`.
2. Remove each `vi.mock('~/modules/bundle/table-writer.app', ...)` from the app's own tests.
3. An app that had set a writer: its tables export as CSV; nothing replaces the hook.

## Verify

```sh
pnpm check
pnpm unused
```
