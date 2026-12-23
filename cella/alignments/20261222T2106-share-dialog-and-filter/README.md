---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: ShareLinkForm, sharedQuerySchema
---
<!-- review:unreviewed -->

# A share dialog opens through `openShareDialog`, and `?shared=true` lists only the shares that open now

A type's share dialog calls `openShareDialog` from `modules/share/share-dialog.tsx` with its `ShareLinkForm` as
`content`. The title names the row through `c:share.title`, and `c:share.text` takes no name. A list that takes
`shared: sharedQuerySchema` filters with `sharedQueryWhere(table, shared)` from `db/utils/share-columns.ts`, which leaves
out ended shares.

## What & why

Each product type with a visitor view opened its own dialog with its own title, and each list compared `shared` alone,
so `?shared=true` also listed shares whose end had passed. `openShareDialog` gives every type one title and a dialog id
that `useSharingRowId` reads to mark the row as current. `useShareFilter` with `countOpenShares` offers a list search's
sharing filter.

## Blast radius

Apps with share dialogs or share list filters for their own types, such as raak's tasks and labels. Without the steps, a
dialog's description loses the row's name and the app's lists count ended shares as shared. No database or cache change.

## Run

No script: manual.

## Manual steps

1. In each `share-<type>.tsx`, replace `dialoger.getState().create(...)` with `openShareDialog({ entityType, rowId, name, triggerRef, content })`; `name` is what the description passed to `c:share.text`.
2. In each list operation, replace `eq(<table>.shared, shared)` with `sharedQueryWhere(<table>, shared)`.
3. Optional: a row menu labels the item `c:shared` with `SharedIcon` while `shareStatus(row)` is `active`, as `attachments-columns.tsx` does.
4. Optional: a table passes `useSharingRowId('<type>')` as `currentRowKey`, and a list search adds `useShareFilter` with `countOpenShares` as its canonical query's `select` (`attachments-bar.tsx`).

## Verify

```sh
! git grep -nE "eq\([a-zA-Z]+\.shared, shared\)|i18nKey=\"c:share.text\"" -- backend/src frontend/src
pnpm check
```

Open a row's share dialog: the title reads "Share" with the row's name. Set a shared row's `share_ends_at` to a past
moment in the dev database and list with `?shared=true`: the row is gone.
