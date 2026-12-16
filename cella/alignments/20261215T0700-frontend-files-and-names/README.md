---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: use-dialoger, use-sheeter, use-dropdowner, use-spotlighter, form-draft, search-chips, wait-for, overlay-store-helpers
roots: frontend, cella
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, b415be77) -->

# Frontend files moved to the folder of their subject, and some exports and names changed

About 150 files under `frontend/src` moved, most of them out of `modules/common/`, `hooks/` and `utils/`: `~/modules/common/dialoger/use-dialoger` is `~/modules/common/dialoger/dialoger-store`, `~/modules/common/form-draft/` is `~/modules/common/form/`, `~/utils/date-short` is `~/utils/format-date`. The data-grid barrels are gone and some exports moved to another file. The codemod re-points the app's imports, `vi.mock` paths and `frontend/src/...` mentions, renames the names whose calls keep their shape (`useSortColumns` to `orderBySort`, `MatchScope` to `MatchTerms`), writes a tab nav's `title={x.name} avatar={x}` as `header={{ entity: x }}`, and moves the app's own files out of a moved folder.

## What & why

Shared frontend code sits in the folder that names its subject: the app shell in `modules/shell/`, overlays in `modules/common/overlay/` and `confirm/`, search in `modules/common/search/`, forms in `modules/common/form/`, editor uploads and menus in `blocknote/uploads/` and `blocknote/menus/`, the runtime from `utils/` in `lib/`. A store file ends in `-store`, and each data-grid export comes from its own file. The other alignments of this upgrade name the new paths: run this one first.

## Blast radius

Every app file that imports a moved file or export, mocks one in a test, or names a `frontend/src` path in text, `cella/cella.config.ts` included. The upgrade moves the template's files and the app's unpinned forks of them. No database or cache change.

## Run

```sh
pnpm cella align run 20261215T0700-frontend-files-and-names                             # report only
pnpm cella align run 20261215T0700-frontend-files-and-names -- rewrite frontend cella   # apply
```

## Manual steps

1. A `by hand: <old> and <new> both exist` line names a template file the app pinned or forked that moved: carry the app's edits into the new file and delete the old one (`git rm`). The codemod already rewrote its path in `cella/cella.config.ts`.
2. A `by hand: ... vi.mock(...)` or `import(...)` line names a mock or a dynamic import of a file whose exports moved: point it at the file that now holds each named export.
3. A test mock of `~/utils/waits` (was `~/utils/wait-for`) that stubs `waitFor` stubs `sleep` in `shared/utils/sleep`, or drops it where it stubs `pause`.
4. An import that still fails after the run names an export that is gone: the alignments after this one say what replaced it.

## Verify

```sh
pnpm cella align run 20261215T0700-frontend-files-and-names
! git grep -nE "modules/common/(form-draft|search-chips|json-viewer)/|/use-(dialoger|sheeter|dropdowner|spotlighter)['\"]|~/utils/(date-(mini|short|full)|wait-for)['\"]" -- frontend/src
pnpm check
```
