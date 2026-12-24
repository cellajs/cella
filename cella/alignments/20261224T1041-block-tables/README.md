---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: tableContent, tableCell, getColspan, getRowspan
---
<!-- review:unreviewed -->

# A table in a description is a block table, whose cells hold blocks

A description's table is a `blockTable` block, and each of its cells holds blocks: `{ type: 'blockTableCell', props, content: Block[] }`. The `table` block, whose cells held inline content, is gone from both schemas. App code that walks description blocks reads cells through `innerBlocks`, and app code that builds a table builds a `blockTable`. A stored `table` block is not converted.

## What & why

BlockNote 0.59 ships block tables: a cell holds paragraphs, lists, code, pictures and files, nested tables included. `serverBlockNoteSchema` and `customSchema` drop `table` with `.except()` and add `blockTable`. `innerBlocks` and `mappedTableCells` (`shared/src/documents/text-from-block.ts`) and `childNodes` (`validate-block-media-urls.ts`) reach cells, so search text, media checks, attachment counts and Markdown export do. The editor's `helpers/table-cells.ts` does the same with typed blocks.

## Blast radius

An app whose own code walks or builds description blocks. Template walkers arrive with the upgrade: an app that reads text through `searchableTextFromBlocks` is unaffected. No migration and no cache change. A description stored with a `table` block before the upgrade loses that table in the view.

## Run

No script: manual.

## Manual steps

1. Search the app's own code for the `grep` terms and for `'table'`. A walk over `block.children` alone misses cell blocks: read them with `innerBlocks`, and rebuild them with `mappedTableCells` (stored JSON) or `withMappedCells` (editor blocks).
2. A table the app builds is `{ type: 'blockTable', content: { type: 'blockTableContent', rows: [{ cells: [{ type: 'blockTableCell', content: [{ type: 'paragraph', content: 'text' }] }] }] } }`. BlockNote's `getColspan` and `getRowspan` return 1 for such a cell: read its `props.colspan` and `props.rowspan`.
3. Recreate by hand any table a description stored before the upgrade: the view leaves it out, and the Yjs relay cannot seed an editor from it.
4. After `pnpm install`, run `pnpm why prosemirror-model prosemirror-view`. An app's lockfile can keep the older copy of each beside the new one, and the editor tests then fail on two schemas: `pnpm dedupe` leaves one.

## Verify

Each table with a description column (`<table>` below) returns 0:

```sh
psql "$DATABASE_URL" -c "SELECT count(*) FROM <table> WHERE description LIKE '%\"type\":\"tableContent\"%'"
pnpm check
```
