---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: openConfirm
---

# `openConfirm` draws a `label` confirm plain unless it passes `variant: 'destructive'`

An `openConfirm` call with `label` and no `resource` now renders `ConfirmForm` in its default look, with no icon of its
own. A call of the app's own whose act deletes, removes, rejects, withdraws or discards something passes
`variant: 'destructive'`, and `icon: TrashIcon` where it relied on the old default icon.

## What & why

`openConfirm` rendered `DeleteForm` for every `onConfirm` call, so an Allow or Enable confirm was drawn red, with Trash
as its icon and Cancel focused first. A call with `resource` still renders `DeleteForm`; a call with `label` renders
`ConfirmForm` with its `variant` and `icon`. Passing both `resource` and `label` no longer typechecks.

## Blast radius

Frontend only. A call with `content` or `resource` is unchanged. A `label` call without `variant` turns plain, which
no check reports. No database, lens or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. List the app's own `openConfirm(` calls that pass `label`; in raak that is `label/primary-labels-card.tsx:158`.
2. Add `variant: 'destructive'` to each one that deletes, removes, rejects, withdraws or discards, and `icon: TrashIcon` where it passed no icon.

## Verify

Every `openConfirm(` call with `label` and a destructive act passes `variant: 'destructive'`; an Allow or Enable
confirm shows its act in the default button color, with the act focused first.

```sh
pnpm check
```
