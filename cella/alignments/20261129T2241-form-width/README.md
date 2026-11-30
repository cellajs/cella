---
breaking: false
clientCacheBump: false
grep: max-w-form, container-form, max-w-350
---

# The settings layouts stop at `max-w-form`

An app that widened its page column and capped `channel-settings-page.tsx` or `account-page.tsx` by hand reverts those
two files: both now carry `max-w-form`. For another form width, it sets `--container-form` in its `app.css`.

## What & why

`--container-form` in `tailwind.css` is 1400px, the page column's own cap in `tailwind-plugin.ts`, and gives
`max-w-form`. `ChannelSettingsPage` and `AccountPage` carry it, so a column an app widens leaves its forms at that
width. In focus view the channel settings layout spans the window, as the column does there. `cn` merges `max-w-form`
with other max widths.

## Blast radius

Not breaking: inside the page column the cap meets the column's own, and no pixel moves. An app that renders
`ChannelSettingsPage` outside a page column sees it stop at 1400px. No lens, database or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. Optional. Revert the app's width caps in `frontend/src/modules/entities/channel-settings-page.tsx` and `frontend/src/modules/me/account-page.tsx` to the template's text.
2. Optional. For a form width other than 1400px, set `--container-form` on `:root` in `frontend/src/styling/app.css`.

## Verify

```sh
pnpm check
```
