---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: isCountInField, edgeless, includeFiles, includeDocuments, hideOwnRole, useChannelTabOptions
---

# One prop per mode: search fields, tab bars, slug fields, tiles, exports and code forms

A search field takes `wide`, a tab bar of listed links is `LinkTabNav`, a slug field takes `checkIn`, a tile takes a
`membership` slot, an export takes `level`, and `TotpConfirmationForm` is `OneTimeCodeForm` with a required `label`.
A channel page passes the Add LTI tab button to `PageTabNav` as `end`.

## What & why

Components took two modes through several flags and read context they leaked: `edgeless isCountInField`, a
`PageTabNav` that took either `parentRouteId` or `tabs`, `SlugFormField`'s `entityType`, `tenantId=""` and
`previousSlug`, `hideOwnRole`, `includeFiles` with `includeDocuments`, `size` with `cancelVariant`. Each mode is now one
prop or one component. `useChannelTabOptions` drops `addTabControl`: a React element in the tab options it returns
to the menu sheet as well.

## Blast radius

Frontend only: an app's search bars, tab bars, channel forms and pages, grids, export entries and their tests, its
`alert-config.app.tsx` and the copied wiring test. Step 3 is the one a typecheck misses. No database, lens or
`clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. `SearchChipsField` and `TableBarSearch` take `wide` for `isCountInField`; `edgeless` goes (always on). raak `task/board-search.tsx:92`; projectcampus `item/feed/item-feed.tsx:311`.
2. `PageTabNav` requires `parentRouteId`; a bar of listed tabs (`tabs`, `activeId`, `fallbackToFirst`, `centerKey`) is `LinkTabNav`. raak `task/board/panel-tab-nav.tsx:27`, `task/board/project-tab-nav.tsx:33`.
3. A page that spreads `useChannelTabOptions` into `PageTabNav` passes `end={<AddLtiTab channel={channel} />}` itself, or loses the Add button without a type error. projectcampus `course/course-page.tsx:60`, `course-section/course-section-page.tsx:64`, `project/project-page.tsx:69`.
4. `SlugFormField` drops `control`, `entityType`, `tenantId` and `previousSlug`: an update form passes `checkIn={{ tenantId, entityType }}` and keeps the stored `slug` in its `defaultValues`, a create form without a tenant passes no `checkIn`. raak `project/create-project-form.tsx:62`, `project/update-project-form.tsx:70`; projectcampus `course/update-course-form.tsx:80`, `course-section/update-course-section-form.tsx:80`, `project/update-project-form.tsx:84`.
5. `ChannelTile` takes `membership` for `hideOwnRole`: `membership={ofAnotherUser ? null : <ChannelTileMembership />}`; `ChannelTileMembership` drops `hideOwnRole`, so a tile renders its fallback itself. raak `project/projects-grid.tsx:66`; projectcampus `channel-tile/channel-grid-tile.tsx:54`.
6. `ExportEntriesOptions`, `channelBundleEntries` and `rowsBundleEntries` take `level: ExportLevel` for `includeFiles` and `includeDocuments`; `rowsBundleEntries` requires `level`, `signal` and `createdAt`, and `readAllRows` requires `signal`. raak `task-export/on-demand/task-bundle-entries.ts:26,61` and the tests `export-round-trip.test.ts`, `channel-bundle-projects.test.ts`, `spreadsheet-golden.test.ts:134`.
7. `alert-config.app.tsx` types its entries `AlertConfigEntry[]` for `AlertBanner[]`; `AlertBanner` takes `seenIn` for `contextMode`. projectcampus `alert-config.app.tsx:7`.
8. `UserCell` drops `readOnly`: `useOpenUserSheet` answers undefined in an embedded frame. A copied members table drops `readOnly={isEmbedded}`.
9. `RenderEnumSelect` requires `currentValue`, `setValue` and `renderOption`, and takes string `options`: a `field="status"` site passes `currentValue={props.row.status}` and `setValue={(row, status) => ({ ...row, status })}`.
10. `TotpConfirmationForm` is `OneTimeCodeForm` in `auth/one-time-code-form.tsx`, with a required `label`; `size="block" cancelVariant="glass"` is `layout="page"`. A copy of `ui/tests/base-ui-wiring.test.tsx` imports the new name.

## Verify

Every channel page whose tab bar spreads `useChannelTabOptions` shows the Add LTI tab button where its route hosts data
tabs. `isCountInField`, `includeFiles`, `includeDocuments` and `hideOwnRole` count zero in the app's own files, and
`edgeless` stays only as a class.

```sh
pnpm check
```
