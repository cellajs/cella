---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: exportToPdf, fetchAllRows, jspdf
---

# Tables export CSV only

A table's View menu exports CSV alone, behind a byte order mark. `exportToPdf` and the `jspdf` packages are gone, and
`fetchAllRows` (`common/data-table/fetch-all-rows.ts`) gave way to `readWholeList` (`query/basic/read-whole-list.ts`).

## What & why

jspdf brought 15 advisories (security review, class C4) for a format no app needed. The View menu has one Export group:
`ViewMenuExport` is the template's CSV (`filename`, `fetchRows`, `selectedRows`) or an app's own export (`format`,
`onExport`), each with an optional `count` note. `readWholeList` reads a list again when a page lost its place, and throws
rather than return it short.

## Blast radius

An app that calls `exportToPdf` or `fetchAllRows` from its own code: the typecheck names each call. An app whose tables
pass only CSV options to `TableBarShell` changes nothing.

## Run

No script: manual.

## Manual steps

1. Replace `fetchAllRows(fetchPage)` with `readWholeList(fetchPage, { list: '<name for its errors>' })` from `~/query/basic/read-whole-list`.
2. Remove each call of `exportToPdf`. A table that needs another format passes `{ format, selectedRows, count, onExport }` as its View menu export.
3. Drop `jspdf` and `jspdf-autotable` from the app's own dependencies, and `canvg`, `core-js` and `html2canvas` from `ignoredOptionalDependencies`, where the upgrade kept them.

## Verify

```sh
pnpm check
pnpm unused
```
