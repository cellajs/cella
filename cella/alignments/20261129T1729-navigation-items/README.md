---
breaking: false
clientCacheBump: false
grep: NavigationConfig, barNavItems, mainNavItems, footerNavItems, navItems
---

# An app can name its nav bar's buttons in `navigation.items`

An app that edited `nav-items.tsx`, `sidebar-nav.tsx` or `app-nav.tsx` to choose or order its nav bar's buttons
lists them in `navigation.items` in `shared/config/config.default.ts` instead, and reverts those files.

## What & why

`barItemIds` in `nav-items.tsx` holds the bar's buttons: `navigation.items` when set. Unset, they are today's bar:
every `base` item but home, then the `footer` items. The desktop bar (`sidebar-nav.tsx`) and the phone bar
(`app-nav.tsx`) both read it through `barNavItemsFor`. The first item carries the brand intro and the loader, and a
listed home draws `HomeIcon`. An item of `type: 'footer'` keeps its place at the sidebar's foot.

## Blast radius

Not breaking: the key is optional, and an app without it gets the same bar on desktop and on phones. No lens,
database or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. Optional. List the app's buttons in order in `navigation.items`, and revert the app's edits of the three files that chose them. An item left out keeps a way in only through a hotkey (`app-nav.tsx`).
2. An app nav item of `type: 'footer'` that an app lists in `items` keeps its place at the sidebar's foot; left out of a set list, it shows on no bar.

## Verify

```sh
pnpm check
```
