---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: hasNextPage, hideEndMarker, isFetchMoreError, limitedView, setColumns, zipName, documentKey, clickOpensPreview, onCoverUpdate, onCoverDelete
---

# List state travels as one object: `paging`, `list`, `columnState`, `files` and `cover`

`useInfiniteRows` returns `{ rows, paging }`, which `DataTable`, `InfiniteLoader` and `useFetchMoreOnDemand` read as
`paging`; `BaseEntityGrid` takes the result as `list` and `preview` for `limitedView` and `onExpand`. `useColumnVisibility`
returns a `columnState` that table bars forward. `BlockNote` and `BlockNoteFullHtml` take `files` and `upload` for
`media`, `zipName`, `documentKey`, `clickOpensPreview` and the static ids; `PageHeader` takes `cover`.

## What & why

Each layer re-declared one state flat, sometimes under new names: five query fields ran through `DataTable`,
`InfiniteLoader` and `useFetchMoreOnDemand`, a column tuple through every bar, a document's file context through
`CollaborativeBlockNote`, and three cover props through `PageHeader`. Each now travels as one object. Only a table with
`paging` shows the end marker. `CollaborativeBlockNote` fills `files` from its scope, takes no `editable`, and a
standalone editor commits before a route loads by itself.

## Blast radius

Frontend only: app tables, grids, bars, editors and channel pages that pass the old props. An unpaged table loses its
"all loaded" dots. No database, lens or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. A destructured `useInfiniteRows` result reads `paging`: `const { rows, paging } = useInfiniteRows(options)`; a `{ ...list }` spread into `DataTable` stays. raak `project/route-components.tsx:112`; projectcampus `course/table/courses-table.tsx:38`, `course-section/table/course-sections-table.tsx:39`, `project/table/projects-table.tsx:48`, `milestone/submissions-sheet.tsx:83`.
2. `DataTable` takes `paging` for `hasNextPage`, `fetchMore`, `error`, `isLoading` and `isFetching`; delete `hasNextPage={false}` and `hideEndMarker` on a table that holds every row. raak `label/primary-labels-card.tsx:240`; projectcampus `milestone/deliverables-sheet.tsx:141,157-161`, `milestone/submissions-sheet.tsx:154,170`.
3. `InfiniteLoader` takes `paging` (`{ hasNextPage, isFetching, error, fetchMore }`), and `fetchOnView={false}` where a virtualized grid fetches; `useFetchMoreOnDemand` takes `{ demand, paging }`. projectcampus `item/feed/feed-list.tsx:37`, `item/feed/item-feed.tsx:353` (`paging={{ hasNextPage: false }}`), `profile/profile-content.tsx:106`, `milestone/deliverables-sheet.tsx:102`, `milestone/submissions-sheet.tsx:89`.
4. `BaseEntityGrid` takes `list` (the `useInfiniteRows` result) for `entities` and the five query fields, and `preview={{ onExpand }}` for `limitedView` with `onExpand`. raak `project/projects-grid.tsx:38`, `workspace/workspaces-grid.tsx:11`; projectcampus `course/courses-grid.tsx:37`, `course-section/course-sections-grid.tsx:40,69`, `project/projects-grid.tsx:51,89`.
5. `useColumnVisibility` returns `{ columns, setColumns }`: a table keeps it as `columnState`, gives `DataTable` `columnState.columns`, and its bar forwards `columnState` to `TableBarShell`; a bar built on `BaseTableBarProps` takes `columnState`. raak `project/table/projects-bar.tsx:19,44`, `projects-table.tsx:31,53`, `task/table/tasks-table.tsx:69,141`, `tasks-table-bar.tsx:42,109` (`<ViewMenu {...columnState}>`); projectcampus `channel-tile/channels-table-bar.tsx:28,55`, the three `*-table.tsx` beside `courses-columns`, `course-sections-columns` and `projects-columns`, `milestone/deliverables-sheet.tsx:61,130`, `milestone/submissions-sheet.tsx:100,143`.
6. `BlockNote` takes `files: { organizationId, tenantId, zipName, documentKey, opensPreview }` and `upload` for `media`, `zipName`, `documentKey` and `clickOpensPreview`, and `BlockNoteFullHtml` takes the same `files` for those and its `tenantId` and `organizationId`. A helper that returns `EditorMedia` gives the editor `upload={media.upload}`. raak `task/create-task-form.tsx:505`, `task/card/task-card-content-expanded.tsx:25-34`, `task/card/task-summary-html.tsx:21`; projectcampus `milestone/static-document-body.tsx:30` and the `baseBlockNoteProps` of `deliverable/deliverable-update-form.tsx:113`, `item/create-item-form.tsx:178`.
7. `CollaborativeBlockNote` fills `files` from its `organizationId`, `tenantId` and `entityId`: a host passes `upload`, and `files` only for `zipName` or `opensPreview`. It drops `editable` and `documentKey`. raak `task/card/task-update-form.tsx:74,83-88`, `label/label-description-form.tsx:40`; projectcampus `common/product-update-form.tsx:67`.
8. `PageHeader` takes `cover={canUpdate ? { onUpdate, onDelete, organizationId } : undefined}` for `canUpdate`, `onCoverUpdate`, `onCoverDelete` and `organizationId`. raak `project/project-page.tsx:65-72`, `project/public-project-page.tsx:30` (drop `canUpdate={false}`); projectcampus `course/course-page.tsx:47-52`, `course-section/course-section-page.tsx:50-55`, `project/project-page.tsx:55-60`.

## Verify

A paged table or grid loads its next page on scroll and shows the end marker once every row is in. A collaborative
description's files open in the carousel, download under the host's `zipName`, and an editor without Yjs saves on
navigation.

```sh
pnpm check
```
