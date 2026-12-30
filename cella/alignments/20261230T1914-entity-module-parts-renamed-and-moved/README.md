---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: bundle/on-demand, bundle/zip-target, bundle/spreadsheet-csv, bundle/export-definition, attachment/presign-batch, attachment/table/table-rows, offline-files-preference
---
<!-- review:unreviewed -->

# Parts that entity modules call have new names, places and arguments

Repoint the imports below and change the calls the compiler lists. `findChannelListIncluded` is `toListedChannelResponses`, `guardChannelTabs`, `ChannelMoreMenu` and `ChannelPageTabs` take no route id, `openEditSheet` hands its form a `close`, `CoverEdit` takes one `save`, and `resolveListTotal` takes the range.

## What & why

The reference modules now have one shape: functions stand in `helpers/`, hooks in `hooks/`, a channel list builds its rows in one call, and a form reports `onSaved` while its opener closes the overlay. The parts that app modules call changed with them. No template route changed its behavior; three operations changed a summary or description.

## Blast radius

Breaking for an app file that calls one of these parts: every channel list operation, raak's task export, and each form opened in an edit sheet. A `vi.mock` of a moved path fails at run time only. No path, database or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. `findChannelListIncluded` is gone: a channel list returns `toListedChannelResponses(ctx, '<name>', rows, include)` from `#/modules/entities/operations/to-channel-response`, and drops its own `withActorRefs`, its `Promise.all` and its merge by index. `include` is `IncludeOption[]`.
2. `resolveListTotal(query, source, { limit, offset, range })`: delete the `range ? … : …` ternary and the `{ kind: 'pageLength' }` source.
3. Type `ProductResponse` comes from `#/modules/entities/operations/to-product-response`.
4. `findListedOrganizations` is `findOrganizationsPage`, `countActiveBundlesOf` is `countExistingBundlesOf`, and `findAttachmentsPage` and `findBundlesPage` take `{ listed, filters }`.
5. `guardChannelTabs(matches, channel)`, `<ChannelMoreMenu channel>` and `<ChannelPageTabs header>`: delete the route id argument and the `parentRouteId` prop.
6. `openEditSheet`: `children` is `(close) => <Form onSaved={close} />`. The form takes `onSaved` and closes no overlay; `UpdateTenantForm` requires it.
7. `CoverEdit`: pass `save={(bannerUrl) => mutateAsync(…)}` in place of `onUpdate` and `onDelete`, and delete the two toasts.
8. `~/modules/bundle/`: `on-demand/{channel-bundle,fetch-all-rows,finish-bundle,volumes,zip-to-disk}` and the root's `blocks-to-markdown`, `sections`, `zip-target`, `spreadsheet-csv` and `export-definition` are in `helpers/`.
9. `~/modules/bundle/`: `open-export-dialog`, `export-dialog`, `run-export` and `upload-volume-texts` are in `dialog/`, `bundles-card` in `card/`, `use-refresh-building` in `hooks/`.
10. `~/modules/attachment/`: `table/table-rows` is `attachments-rows`, `offline-files-preference` and `offline-files-setting` are in `offline/`, `presign-batch` in `helpers/`, `use-can-upload-attachments` in `hooks/`.
11. `attachmentDialogParam` and `attachmentGroupParam` come from `~/modules/attachment/search-params-schemas`.
12. `useAttachmentKindFilter` is `useAttachmentSearchFilters({ organizationId, search, setSearch })`, which returns every filter of the attachments search.
13. Types `TenantsRouteSearchParams` and `SubmissionsRouteSearchParams` are `TenantsSearch` and `SubmissionsSearch`.
14. `shared/config/config.default.ts`: delete `pageSizes.attachments`, which nothing reads.

## Verify

```sh
pnpm sdk
pnpm check
git grep -n -E "bundle/on-demand|attachment/presign-batch|attachment/table/table-rows" -- frontend/src   # prints nothing
```
