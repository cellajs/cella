---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: channelUpdateOptions, showTakenSlug, ChannelMoreMenu, ChannelPageTabs, seqRangeOf, batchable, UpdateUserForm
---
<!-- review:unreviewed -->

# A taken slug shows on its field alone, a channel page needs its tabs slot, and a range fetch takes no filter of the list

Read the app's own forms with a slug field, channel pages, product list operations and update options. A form shows a taken slug with `showTakenSlug`, a channel page's layout route declares `tabsSlot`, a list's own filters stay out of a range fetch, and a description update needs no `batchable`.

## What & why

`channelUpdateOptions` and the two user updates toast `slug_exists` no longer: the form showed it on the field and the toast said it twice. `ChannelMoreMenu`, `ChannelPageTabs` and `guardChannelTabs` find the layout route by its `tabsSlot` and throw without one. The attachment list applied `shared` and `kinds` in a range fetch, where a row that left the filter never reached the caches. `sendQueuedUpdates` sends a description update alone.

## Blast radius

Frontend forms with a slug field and channel pages; backend list operations copied from attachment's. A form without `showTakenSlug` shows nothing for a taken slug. A channel page without `tabsSlot` throws when it renders. No path, database or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. A form that sends a slug through `channelUpdateOptions` or a user update passes `onError: showTakenSlug(form)` (raak: the project form).
2. A mutation with a `meta` of its own spreads `takenSlugMeta` from `~/query/query-meta` (tracy); projectcampus deletes its three own `meta`.
3. The layout route of a page that renders `ChannelMoreMenu` or `ChannelPageTabs` has `staticData.tabsSlot: '<type>.tabs'` (raak: `project/$slug`).
4. A product's list operation adds its own filters only without a range, as `if (!range && …) filters.push(…)`; a `channelId` still narrows.
5. A page query passes its `range` to `resolveListTotal`: without it a range fetch counts a total it does not need.
6. Delete `batchable: (ops) => !('description' in ops)` and `batchable: () => true`; keep a condition of the product's own.
7. An opener of `UpdateUserForm` passes `onSaved` to close its overlay.

## Verify

Save each form with a slug another row holds: the slug field shows the error and no toast appears. Open each channel page signed in as a member: it renders its tabs. Then:

```sh
pnpm check
git grep -n "batchable" -- frontend/src/modules   # prints only conditions of the app's own
```
