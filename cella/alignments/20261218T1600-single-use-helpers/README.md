---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: createSpanStoreProcessor, registerModule, onModuleRegister, validateAncestorIds, getEntityPolicies, pathSegments, pathStartsWith, createActionRecord, slotArrangement, isDocumentNode, getDecisionsPerRow, filterWithRefusal, takeWithRestriction, startSyncSpan, channelPathColumn, setAdmittedServiceActor, checkIpRateLimitStatus, sanitizeEmailSubject, createUpdateItemSchema, batchUpdateBodySchema, generateServerHLC, withinTimeout, removeRow, invalidateDetail, dropRow, rewriteUrlToSlug, copyBlocksToClipboard, getFileIcon, hasDefaultFilters, shouldFireEvent, dateMiniKind, placeholderBlob, useTotalUnseenCount, invalidateUndelivered
---
<!-- review:unreviewed -->

# Helpers with one caller are written at that caller

About forty exported helpers that one or two template files called are inlined, private or narrowed, and the `shared` barrel exports only what another package imports. An app that imported one writes the expression the steps below give, and a type the barrel drops stays importable from its own file.

## What & why

A review of rarely-called exports found helpers more general than their callers need. In `shared`: `createSpanStoreProcessor`, `registerModule`, `onModuleRegister`, `validateAncestorIds`, `getEntityPolicies`, `createActionRecord` and fifteen barrel names are gone. In the backend: `filterWithRefusal`, `lib/sync-metrics.ts`, `channelPathColumn`, `setAdmittedServiceActor`, `checkIpRateLimitStatus`. In the frontend: `removeRow`, `rewriteUrlToSlug`, `copyBlocksToClipboard`, `getFileIcon`. In CDC, eleven files of `cdc/src/utils` are one `cdc/src/lib/row-image.ts`.

## Blast radius

projectcampus imports `getEntityPolicies` in one test. tracy's edit of `cdc/src/lib/tracing.ts` conflicts on one import line. raak: none found. No database, wire or `clientCacheVersion` change. An app that imports none of the `grep` names is unaffected.

## Run

No script: manual.

## Manual steps

1. projectcampus, `backend/tests/security/draft-channels-app.test.ts`: write `(policyMatrix[entityType] ?? [])` for `getEntityPolicies(policyMatrix, entityType)`.
2. tracy, `cdc/src/lib/tracing.ts`: take upstream's file and keep `activeSpanIsSampled` on the import from `shared/telemetry/tracing`.
3. A config type from `shared` (`FederationConfig`, `NavigationConfig`, `RequiredConfig`, `S3Config`, `S3ConfigInput`): import it from `shared/config-builder/types`; `ResolvedAncestor` from `shared/config-builder/entity-hierarchy`; `authPath` from `shared/config-builder/service-paths`.
4. A permission name from `shared`: `AncestorChannelIds` from `shared/permissions/engine/types`, `PolicyCell` from `shared/permissions/types`, `PermissionResult` from `shared/permissions/check-access`, `isRowCondition` from `shared/permissions/row-conditions`.
5. `pathSegments(path)` is `path.split('/')`; `pathStartsWith(path, prefix)` is ``path === prefix || path.startsWith(`${prefix}/`)``.
6. `validateAncestorIds(row)`: build the row with `rowToCheckFrom` or `rowToCheck`, which throw `MissingAncestorError` for an `undefined` ancestor id and pass `null`.
7. `onModuleRegister` in backend code: `onBackendModuleRegister` from `#/lib/module`, which replays modules registered earlier.
8. `createSpanStoreProcessor`: a `SpanProcessor` object of the service's own, as `debugProcessor` in `cdc/src/lib/tracing.ts`.
9. `createActionRecord(fn)` is `recordFromKeys(appConfig.entityActions, fn)`; `slotArrangement(slot)` is `appConfig.arrangements[slot]`; `isDocumentNode` is `isRecord` from `shared/utils/as-record`.
10. `getDecisionsPerRow` answers an array: read the decision at the row's index.
11. `filterWithRefusal` and `takeWithRestriction`: filter the items in the operation and build the state from `createRefusalState()`, as `keepItemsWithFreeSlug` does.
12. `createUpdateItemSchema` and `batchUpdateBodySchema`: read `xContract.batchUpdateBodySchema`, or call `createBatchUpdateBodySchema(opsShape)`.
13. `generateServerHLC` takes its `sourceId`: pass `'server'` where a call passed none. `withinTimeout(pending, ms)` answers nothing and drops a rejection.
14. `setAdmittedServiceActor`: `setServiceActor` from `#/middlewares/guard/machine-guard`. `checkIpRateLimitStatus(ctx, limiter)` is `checkRateLimitStatus(limiter, keyPartOf('ip', getIp(ctx) ?? ''))`.
15. `channelPathColumn(type)` is part of `channelColumns(type)`. `startSyncSpan` and `sanitizeEmailSubject` are private to `activity-bus.ts` and `mailer.ts`.
16. `removeRow` and `dropRow`: `dropRows(lane, ids)` from `~/query/sync/sync-cursor`. `invalidateDetail(id, keys)` is `queryClient.invalidateQueries({ queryKey: keys.detail.byId(id), refetchType: 'none' })`.
17. `invalidateUndelivered` takes one `path`. `resolvePreviewImageUrl`, `resolveOriginalFileUrl` and `resolveBlockNoteFileRef` take their context argument always.
18. `copyBlocksToClipboard(text)` is `writeBlocksToClipboard(blocksForExport(getParsedContent(text) ?? []))`; `getFileIcon(...)` is `getFileKind(...).icon`.
19. `shouldFireEvent(event, tags)` is `!isTypedInField(event, tags)`; `dateMiniKind(date, options)` is `describeDateMini(date, options).kind`.
20. `UnseenNavBadge` is in `~/modules/navigation/unseen-nav-badge`. `rewriteUrlToSlug`, `hasDefaultFilters`, `placeholderBlob` and `useTotalUnseenCount` are part of their one caller.
21. A CDC import from `cdc/src/utils` of `convertRowKeys`, `isTombstone`, `changesOf`, `stripRowData`, `pickPermissionRowData` or `getStringValue`: import it from `cdc/src/lib/row-image`.

## Verify

```sh
pnpm check
pnpm test
```
