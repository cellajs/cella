---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: markChannelDetailsStale, markView, rowMark, markFailed, markUploaded, markKeysLinked, sync_bulk_markers, review-marks, bn-file-tile-mark
generate: true
roots: frontend/src, backend, cdc
---
<!-- review:unreviewed -->

# `mark` means seen, read or the logo, `marker` a comment the CLI reads, and the table is `sync_bulk_writes`

A cached query that must refetch is `invalidated`: `writeKeepingMark` is `writeKeepingInvalidated`, `cancelKeepingMark` is `cancelKeepingInvalidated` and `markView` is `invalidateView`. A small sign on a control is a `badge`, `SeenMark` is `SeenObserver`, and `sync_bulk_markers` is `sync_bulk_writes`. The codemod renames the exports; the table takes a migration.

## What & why

"Mark" named about ten things: a refetch, a badge, a status change, a seen row, the logo, a CDC row. It now names a person's seen or read state of a row and the brand's logo mark. A marker is a comment in a file that the CLI reads: the review marker and the `// fork:` marker. Every other use took the name of what it does.

## Blast radius

An app whose own code imports a renamed export, sets `mark` on a nav item or `rowMark` on a menu section, or names `sync_bulk_markers` in SQL. Every app migrates the table. No API, locale or client cache change.

## Run

```sh
pnpm cella align run 20261216T1620-mark-vocabulary
pnpm cella align run 20261216T1620-mark-vocabulary -- rewrite frontend/src backend cdc
```

## Manual steps

1. On a nav item `mark` is `statusBadge`, and on a menu section `rowMark` is `rowBadge`.
2. `markChannelDetailsStale()` is `invalidateChannelDetails(null, 'none')`. `invalidateChannelDetails` takes `'active'` or `'none'` as its second argument: an existing call passes `'active'`.
3. On `attachmentStorage`, `markUploaded` is `recordUploaded`, `markUploadedWithKeys` is `recordUploadedWithKeys`, `markFailed` is `recordUploadFailure` and `markKeysLinked` is `recordKeysLinked`. On a Yjs connection `markStored` is `setStored`.
4. Not caught by the compiler: CSS that names `.bn-file-tile-mark` takes `.bn-file-tile-extension`.
5. Not caught by the compiler: an app that changed `lefthook.yaml` or the root `check` script points them at `shared/scripts/write-review-markers.ts` and `pnpm review-markers`.
6. Run `pnpm generate --hints "$(cat cella/alignments/20261216T1620-mark-vocabulary/hints.json)"`. It renames the table. Put the statements of `data.sql` after that rename: without them the old triggers stay beside the new ones.
7. When this migration, or an earlier one production has not run yet, writes rows of captured tables, put `INSERT INTO sync_bulk_markers (label) VALUES ('migrate:<name>');` at its very top. The migrate step writes that row itself only once the table has its new name.
8. A script or runbook that writes the row by hand names `sync_bulk_writes`.

## Verify

```sh
pnpm generate   # a second run reports the migration unchanged
pnpm check
pnpm test:registry
```
