---
breaking: false
clientCacheBump: false
grep: PageHeader, pageHeader
---

# A page header can be one line: `theme.pageHeader: 'line'`

An app that replaced the cover band of the organization page or the user profile with a header line of its own sets
`theme.pageHeader: 'line'` in `shared/config/config.default.ts` and reverts those pages to the template's text.

## What & why

`PageHeader` in `common/page/header.tsx` reads `appConfig.theme.pageHeader`. Unset or `'cover'`, it draws the cover
band. `'line'` draws one `<header>` in the page column: the avatar, the name, the context line when the entity has
parents or the page passes a `subline`, and the `panel` at the end. In the line, the organization page drops the
padding around its Joined button, and the profile's picture button is 24px.

## Blast radius

Not breaking: the key is optional, and an app without it keeps the cover band on every page. No lens, database or
`clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. Optional. Set `pageHeader: 'line'` in `theme` in `shared/config/config.default.ts`, and revert the app's edits of `organization-page.tsx` and `user-profile.tsx` that drew a line of their own.
2. Optional. An app page that pads its `panel` for the cover's bar leaves that padding out in the line, as `organization-page.tsx` does.

## Verify

```sh
pnpm check
```
