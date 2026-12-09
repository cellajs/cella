---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: titleContent, headerClassName, triggerId, searchLayout, outsideScroll, closeSheetOnRouteChange, removeOnRouteChange, navSheetId
---

# Overlay options name what they do: `layout`, `title`, `titleHidden`, and no `triggerId`

A dialog's `dock: 'bottom'` is `layout: 'dock'`, a dialog's or sheet's `titleContent` is its `title`, `headerClassName: 'hidden'` is
`titleHidden: true`, and a dropdown drops `triggerId`. A sheet that stays on a route change passes `keepOnRouteChange`,
`removeOnRouteChange` takes the target pathname, and `navSheetId` comes from `~/modules/navigation/nav-sheet`. A side
`DrawerHeader` now shows a close X.

## What & why

The dialoger, sheeter and dropdowner grew one option per caller. A dialog's `layout` (`search`, `page`, `dock`) replaces
`searchLayout`, `outsideScroll` and `dock`; `title` renders as given; a dropdown toggles on its `triggerRef` element. A
sheet's `pinned` and `keepOnRouteChange` replace the sheeter's nav-sheet branches. `DialogContent` takes one `placement`,
and a sheet's content reads `useOverlayClose()`. All three headers default `closeButton` to true; a bottom drawer hides it.

## Blast radius

Frontend only, app code that opens overlays with the renamed options. `DropdownData.id` is a string. An app's own
side-drawer `DrawerHeader` gains an X, which typecheck does not report. No database, lens or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. `dock: 'bottom'` becomes `layout: 'dock'`; raak `label/label-selected-buttons.tsx:88`, `task/task-selected-buttons.tsx:143`.
2. `titleContent: X` becomes `title: X`, in `create` and `update`; raak `project/add-projects.tsx:113`, `project/project-actions.tsx:43,57`, `task/task-sheet-handler.tsx:145`, `workspace/create-workspace-form.tsx:177`, `workspace/workspace-settings.tsx:19`; projectcampus `common/dialoger/fullscreen-create-dialog.tsx:10` (after the `...options` spread), `course-section/create-course-section-form.tsx:134`, `course/create-course-form.tsx:145`, `project/create-project-form.tsx:222`.
3. `headerClassName: 'hidden'` becomes `titleHidden: true`; projectcampus `item/feed/item-feed.tsx:228`, `material/materials-list.tsx:108`. raak `task/task-sheet-handler.tsx:147` drops its title overrides: the sheet title clips sideways only already.
4. Delete `triggerId` from dropdown options and the helpers that pass it on; raak `label/epic-projects.tsx:151,154`, `label/label-options-button.tsx:72`, `project/public-project-actions-menu.tsx:25`, `task/board/project-actions-menu.tsx:100`, `task/card/task-options-button.tsx:101`, `task/create-task-form.tsx:557,607,654`, `task/helpers/open-task-dropdown.tsx:23,77,81,114`, `task/task-selected-buttons.tsx:100,190`, `workspace/header/action-buttons.tsx:115`; projectcampus `channel-tile/label-chip.tsx:71`, `deliverable/open-deliverable-preview-dialog.tsx:57`, `deliverable/own-deliverable.tsx:58`, `item/card/item-card-header.tsx:128`, `item/helpers/open-item-labels-dropdown.tsx:9`, `material/material-tile.tsx:98`, `milestone/milestone-box.tsx:122`.
5. raak `capture/extension-bridge.ts:117-118`: call `removeOnRouteChange(capturePath)` and drop the `navSheetId` import.
6. Any other compiler error here has a one-line fix: `sheeter.mount(c, d)` is `create(c, { ...d, open: false })`, `openNavSheet(..., { stacked: true })` is `openStackedNavSheet`, `instantClose` goes (the opener removes its dialog in `onClose`), `Carousel`'s `isDialog` is `arrowKeysAlways`, and `ComboboxSearchInput`'s `size` and `spinnerDelay` go (a `SearchDialogBar` sizes its field).
7. Read the app's own `DrawerHeader`s: a side drawer now shows an X, and `closeButton={false}` keeps it off. raak `demo/demo-bar.tsx` opens from the bottom and stays as it is.

## Verify

A dropdown trigger pressed twice opens and closes its dropdown, a confirm from a selection bar docks in the bar's place,
and raak's capture flow closes an open task sheet before it navigates.

```sh
pnpm check
```
