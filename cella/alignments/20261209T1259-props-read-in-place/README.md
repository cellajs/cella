---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: getSeenChannelId, buildSlugOverrides, readRequiresOnline, revalidateIfStale, disabledReason, onNavItemClick
---

# Components read what callers handed them: `SeenMark`, the delete and archive cards, `resolveChannelBySlug`

`SeenMark` takes the product `row` and derives its channel through `getSeenChannelId`. `DeleteToolCard` and
`ArchiveToolCard` take the `channel` and derive `name`, `resource` and the dialog id, and `DeleteChannels` derives
`resource`. `resolveChannelBySlug` takes `slugParam` and the router's `cause`. `openInviteDialog` builds its own
description, and `persistAttachments` types `placement` by the hierarchy's id columns.

## What & why

Callers passed values the component could read itself: a row's own ids, a channel's name and type, a route param
named twice, the router's `cause` as a boolean. Each prop is gone and the component reads it in place.
`readRequiresOnline` goes: offline, both of its branches answered the detail the seed had just written.
`DeleteToolCard` loses `disabledReason`, which nothing passed, and renders `children` where it rendered `HideForMe`.

## Blast radius

Frontend only: an app's settings tools, channel route logic, seen marks, invite calls and upload persisters. No
database, lens or `clientCacheVersion` change. An app that copied none of these calls is unaffected.

## Run

No script: manual.

## Manual steps

1. `<SeenMark row={row} />` replaces `productId`, `tenantId`, `organizationId`, `channelId` and `productType`. raak `task/card/task-card.tsx:168`, `task/table/tasks-columns.tsx:140`; projectcampus `item/card/item-card.tsx:100`, whose `channelId` prop then serves the mark no more: its views count under `getSeenChannelId('item', item)` in every feed.
2. `DeleteToolCard` takes `channel` for `name`, `resource` and `dialogId`; an organization card passes `<HideForMe channel={organization} />` as its children. raak `workspace/settings-tools.tsx:49`, `project/settings-tools.tsx:134`; projectcampus `course/settings-tools.tsx:64`, `course-section/settings-tools.tsx:67`, `project/settings-tools.tsx:64`.
3. `ArchiveToolCard` drops `name` and `resource`, and `DeleteChannels` drops `resource`. Both read the key `c:<entityType>`, which each channel type needs. raak `project/settings-tools.tsx:119`; projectcampus `course/settings-tools.tsx:57`, `course-section/settings-tools.tsx:60` (`c:courseSection` exists), `project/settings-tools.tsx:57`.
4. `resolveChannelBySlug` takes `slugParam: '<param>'` for `idOrSlug` and `buildSlugOverrides`, and `cause` for `revalidateIfStale`; drop `readRequiresOnline`. raak `workspace/route-logic.ts:31`, `project/route-logic.ts:28` (it also takes `cause` from its `beforeLoad` arguments); projectcampus `course/route-logic.ts:15`, `course-section/route-logic.ts:15`, `project/route-logic.ts:15`; the forks' copies of `resolve-channel-by-slug.test.ts`.
5. `openInviteDialog` drops `description`: a channel invite names the channel, a system invite reads `c:invite_users.text`. raak `project/project-actions.tsx`, the call that alignment `20261209T1220-overlay-close-forms` step 5 adds.
6. `persistAttachments` and `parseUploadedAttachments` type `placement` as `AttachmentPlacement` (an id column of a channel below the organization), and `useAttachmentsUploadDialog` takes the channel. A placement built under another key fails typecheck: raak `task/helpers/create-task-upload-persister.ts:17`, `capture/capture-draft.ts:23`; projectcampus `common/product-editor-media.ts:16`.
7. `SidebarNav`, `BottomBarNav` and the nav buttons take no click handlers: a button calls `useTriggerNavItem()` and an organization button `openOrganizationMenu`. An app that renders `SidebarOrganizationButtons` drops `onClick` and `onNavItemClick`.

## Verify

Seen marks count under the row's home channel, the delete and archive cards open their dialogs, and a slug URL resolves
online and offline.

```sh
pnpm check
```
