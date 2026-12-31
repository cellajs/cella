---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: NotificationLinkSearch
---
<!-- review:unreviewed -->

# Opening a row marks its notifications read, and a view without a deep link param says so itself

A page whose URL holds a product's `deepLinkParam` marks that row's notifications read by itself. A card that shows the row in full without the param renders `<ThreadObserver threadId={row.id} />`. The type `NotificationLinkSearch` is `ProductLocation`, and a notification link has no `nid`.

## What & why

A notification was marked read only from the inbox sheet and from an email link: a person who opened the task on their own kept its count on the bell, and a push link never marked. The thread is now the unit of reading. `useMarkNotificationsReadMutation` takes an optional `meta`, and lowers the cached `unreadCount` by the rows it marks.

## Blast radius

Nothing breaks at runtime: an app without the manual steps keeps the old behavior for views that unfold in place. App code that imports `NotificationLinkSearch` stops compiling. No database or `clientCacheVersion` change, and links in emails already sent keep working.

## Run

No script: manual.

## Manual steps

1. Find each view that shows a row's whole description or its comments without `deepLinkParam` in the URL, and render `<ThreadObserver threadId={…} />` from `~/modules/notification/thread-observer` in it. A collapsed card gets none.
2. raak: the expanded task card, with the task's id. The task sheet needs nothing.
3. projectcampus: the open comments of `ItemCard`, with the item's id. A comment's thread is its item.
4. `NotificationLinkSearch` becomes `ProductLocation`, from the same file.

## Verify

Mention a second user in a row, open that row as them without the bell, and expect the bell's count to drop.

```sh
pnpm check
```
