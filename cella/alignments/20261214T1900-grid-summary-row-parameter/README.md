---
breaking: true
clientCacheBump: false
caughtBy: compiler
roots: frontend/src
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, c91208a7) -->

# The data grid's types take the row type alone

`Column`, `ColumnOrColumnGroup`, `RenderCellProps` and the grid's other generic types lost their second type parameter, the summary row. The codemod drops the second type argument where an app's table passes one.

## What & why

The grid threaded `SR` (`TSummaryRow`) through 114 lines in 20 files, and it renders no summary rows. Each type now takes `TRow` alone: `Column<Row>`, `RenderCellProps<Row>`, `DataGridProps<Row, Key>`.

## Blast radius

An app table or cell renderer that writes a second type argument (`Column<Row, unknown>`). One that writes the row type alone is unaffected. Types only: no runtime change, no database change, no `clientCacheVersion` bump.

## Run

```sh
pnpm cella align run 20261214T1900-grid-summary-row-parameter                           # report only
pnpm cella align run 20261214T1900-grid-summary-row-parameter -- rewrite frontend/src  # apply
```

## Manual steps

1. A grid type imported under another name (`Column as GridColumn`) or re-exported by an app file is not rewritten. The type check reports it as "Expected 1 type arguments": drop the second argument by hand.

## Verify

```sh
pnpm check
```
