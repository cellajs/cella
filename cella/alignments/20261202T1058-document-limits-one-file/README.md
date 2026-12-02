---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: nests-too-deep, SyncStatus, verifyNotificationSignature, validateBlockMediaJson, validateBlockMediaUrls, requestBytes
---

# A document's bounds live in one file, and editor and export helpers have one home each

Import `nestsTooDeep`, `bracketDepth` and `maxBlockDepth` from `shared/utils/document-limits`: `shared/utils/nests-too-deep`
is gone. The typecheck names every other export below that an app's own code still reads from its old place.

## What & why

A follow-up to the export and paste work gave each rule one owner. The size and depth bounds of a document share
`shared/utils/document-limits`. The editor's change helpers moved beside the guard that measures them. `SyncStatus`
became `EditorStatus`, since it also shows how full a document is. The packer's signed form post is a callback in the
code, as a notification is an inbox row.

## Blast radius

An app whose own code imports one of the moved or removed names: the typecheck flags each. An app that only carries the
template files changes nothing. No database or wire change.

## Run

No script: manual.

## Manual steps

1. `shared/utils/nests-too-deep` becomes `shared/utils/document-limits`, with the same names.
2. `changeWithinLimit`, `replaceBlock`, `withinDocumentLimit`, `applyChanges` and `DocumentChange` come from `~/modules/common/blocknote/document-guard-extension`; `documentState` there takes the editor's ProseMirror state.
3. `InsertedBlocks` comes from `~/modules/common/blocknote/types`, and `InsertedContent` from `helpers/pasted-text`.
4. `requestBytes(blocks)` becomes `documentRequestBytes(JSON.stringify(blocks))`, and `putInLimits.documentBytes` becomes `maxDocumentRequestBytes`.
5. `pause` comes from `~/utils/wait-for`, beside `abortable`; a test that mocks that module whole spreads the original.
6. `SyncStatus` in `blocknote/sync-status` becomes `EditorStatus` in `blocknote/editor-status`.
7. `verifyNotificationSignature` becomes `verifyCallbackSignature` (`#/lib/transloadit`).
8. `validateBlockMediaJson` and `validateBlockMediaUrls` are gone: `assertBlockMediaUrls` refuses, `hasUntrustedMediaUrls` answers, `findRefusedMediaBlocks` lists.
9. `bundleReservedPaths` and `bundleReadmePath` come from `shared/bundle/manifest`.
10. `downloadGroupFiles` requires `signal` and `onProgress`, and an attachment editor's media requires `tenantId`.
11. `YjsRefusal` comes from `shared/utils/yjs-protocol`.

## Verify

```sh
pnpm check
pnpm unused
```
