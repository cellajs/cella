---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: registerDescriptionDerivation, createDescriptionUpdater, offline-unsynced, useStoredYDoc
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, 18315074) -->

# Description columns register in one call, and the Yjs connection reports a phase

`registerDescriptionColumns(type, cols)` and `registerDescriptionDerivation(type, fn)` are one `registerDescriptionColumns(type, { columns, derive })`, and `createDescriptionUpdater(type, entity, update)` is a call of `saveDescription` inside the editor's `onCommit`. `useYjsConnection` answers a `phase` and `unsaved`, `useStoredYDoc(key)?.stored` is `useIsStoredYDoc(key)`, parked edits replace the "unsaveable" names, and the Yjs connection and store files split into smaller ones.

## What & why

A product's description columns and the fields derived from its description belong together, so one registration holds both. The connection's booleans (`ready`, `stopped`, `deleted`) allowed states that cannot happen; one `phase` allows only real ones. The codemod moves the imports and renames `UnsaveableReason`, `UnsaveableYDocRecord`, `parkUnsaveable`, `showUnsaveableNotice` and `startYjsStore`.

## Blast radius

An app with its own product entities that have a description, its own description forms, or code that reads the Yjs connection or stored documents. No database or cache change.

## Run

No script: manual.

## Manual steps

1. `registerDescriptionColumns(type, cols)` with `registerDescriptionDerivation(type, fn)` is `registerDescriptionColumns(type, { columns: cols, derive: fn })` from `~/modules/common/description/description-columns`.
2. `createDescriptionUpdater(type, entity, update)` is `(description, collaborative) => saveDescription(type, entity, description, collaborative, update)` from `description/description-updater`, passed as the editor's `onCommit`.
3. `useStoredYDoc(key)?.stored` is `useIsStoredYDoc(key)` from `yjs/use-yjs-connection`.
4. An app layout that mounts `ParkedNoticesOnBoot` drops it; `UnsaveableYDocRecord.generation` is gone.
5. `useYjsToken(ref)` is `useQuery(yjsTokenQueryOptions(ref))` with `usableToken` from `yjs/query`.
6. `createHttpLink(...)` is `new HttpLink(...)` from `yjs/http-transport`, whose port type is `HttpLinkPort`.
7. Code that reads `useYjsConnection`: `ready`, `stopped`, `stopReason`, `deleted` and `transport` are `phase` (`'ready'` with `transport`, `'ended'` with `reason` and `wasReady`), and `unsynced` is `unsaved`.
8. A `DescriptionConnection` of `'offline-unsynced'` is `'offline-unsaved'`, and a store writer's option `unsynced` is `unsaved`.
9. A mock that `satisfies BlockNoteContentApi` adds `hasUploads(): boolean`.
10. `InPlaceDescription`'s `warm`, `onClickCapture` and `onEditorReady` change identity with `canEdit`, `editing` and `description`: an effect that lists them reruns when those change.

## Verify

```sh
! git grep -nE "registerDescriptionDerivation|createDescriptionUpdater|offline-unsynced|useStoredYDoc" -- frontend/src
pnpm check
```
