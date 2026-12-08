---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: getHeaderRowHeight, mount-fade
---

# A placeholder fades in by itself and a table draws its pending rows

`Skeleton` fades in over 300 ms from its first frame, then pulses: a wrapper of the app's own that gave a group of them
`mount-fade duration-300` drops both classes. `DataTable` draws its pending rows on its own columns, under its real
header, and its rows fade in over 150 ms. `getHeaderRowHeight` is no longer exported from the data grid.

## What & why

The fade sat on the wrapper of each group of placeholders, and a placeholder of an app's own had none unless its author
added one. The table's placeholder was a second table: 20 rows of bars that followed no column, with bars for the column
names, and the page moved when the rows arrived. `--animate-skeleton` in `tailwind.css` and `pendingRows` on `DataGrid`
are new; `DataTableSkeleton` is gone.

## Blast radius

Frontend only, visual. The compiler names an import of `getHeaderRowHeight`. A wrapper that keeps `mount-fade
duration-300` still works: its placeholders reach full strength a little later. No database, lens or
`clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. Drop `mount-fade` and `duration-300` from each wrapper in the app's own code that holds only `Skeleton`s.
2. Give the element that mounts in a placeholder's place `mount-fade`: it fades in over 150 ms.
3. An import of `getHeaderRowHeight` copies the function, one line in `data-grid.tsx`.

## Verify

```sh
pnpm check
```

Open a table with its read slowed down: the header and the column names stand from the first frame over rows of one bar
per cell, and the rows fade in.
