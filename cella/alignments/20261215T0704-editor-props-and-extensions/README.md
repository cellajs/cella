---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: updateData, checkedExtension, checkboxId, data-checkbox-id, checkboxes-state, checklist-item-shortcuts
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, 362438f6) -->

# The editor commits through `onCommit`, adds the checklist itself, and its paste and file helpers moved

The editor's `updateData` prop is `onCommit` on `BlockNote`, `CollaborativeBlockNote` and `useDocumentCommit`. An app drops `checkedExtension({ persisted: true })` from its editor's extensions, since the collaborative editor adds the checklist itself, and a checklist item is found by its block id where it had a `checkboxId`. A fork of the slash menu takes the template's `blocknote/menus/slash-menu.tsx` and keeps only its own change. The link-card paste is a function, and the paste and file helpers sit in smaller files.

## What & why

`updateData` named what the editor hands its owner on commit. The checklist state lives in the collaborative document, so its extension belongs to the editor that owns that document. Stored documents that hold the old `checkboxId` prop still load. `updateData` is a common word in app code, so the codemod leaves it: the compiler and a test mock's props find it.

## Blast radius

An app with its own editor forms, description forms or tests that mock the editor, and an app that forked the slash menu or reads checklist items. No database or cache change.

## Run

No script: manual.

## Manual steps

1. `updateData={...}` on `BlockNote`, `CollaborativeBlockNote` or `useDocumentCommit` is `onCommit={...}`, in a test's editor mock too.
2. Drop `checkedExtension({ persisted: true })` from an editor's `extensions`; where an editor outside the collaborative one needs it, `checkedExtension` is `checklistExtension` and `persisted` is `toggles`.
3. `toggleChecklist(checkboxId)` takes the item's block id, and code that read `props.checkboxId` or `[data-checkbox-id]` reads the block id (`.bn-block-outer[data-id]`).
4. Code that reads an extension by its key: `'checkboxes-state'` is `'checklist'`, and `'checklist-item-shortcuts'` is `'checklistShortcuts'`.
5. An app that forked `custom-slash-menu/slash-menu.tsx` takes the template's `menus/slash-menu.tsx`, re-applies only its own change, and keeps `SlashItemKeys` a type in that file (`blocknote/types` no longer exports it); `SlashMenuCounts` is gone.
6. `linkCardPasteExtension({ getScope })` is the function `pasteLinkCard(editor, data, orgContext)` from `link-card/link-card-paste`, `LinkCardScope` is `QueryOrgContext` from `~/query/types`, and `pasteByKind(context, media, maxLines)` is `pasteByKind(context, { media, linkCardOrgContext, maxLines })`.
7. Pasted files go through `pasteFiles(editor, data, media)` from `blocknote/uploads/file-entry-extension`; the file-entry extension handles drops only.
8. `useEditorKeyboard(opts)` is `handleEditorKeys(event, opts)` in `blocknote/helpers/editor-keys`, and `useYjsUndoManagerFix` is gone: `undoSelectionExtension` resubscribes on mount.
9. `openMediaCarousel` is `openMediaBlocks(blocks, context, { blockId, triggerRef, shown })`, and `showToggles`, `openedByMatch`, `storeToggleOpen` and `subscribeToggleStates` are one `useStaticToggles(containerRef, html, enabled)`.
10. `warnBeforeUnload` and `trackUpload` are `holdUnload()` from `~/hooks/use-before-unload`, `setPresenceLive` is `editorPropsStore(editor)` from `custom-elements/media/editor-props-extension`, and `isFlaggedUploading` is gone.
11. `insertFiles` takes `at: { replaces: string[] }` as well, and `FileBlockProps` is a type picked from `MediaBlockProps` in `custom-elements/media/media-props`.

## Verify

```sh
! git grep -nE "updateData=|checkedExtension|props\.checkboxId|data-checkbox-id|linkCardPasteExtension" -- frontend/src
pnpm check
```
