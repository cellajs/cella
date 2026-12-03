---
breaking: true
clientCacheBump: false
caughtBy: compiler
---

# The nav bar's widths are Tailwind variables

`appConfig.theme.navigation` keeps `sidebarTextLabels` alone: `sidebarWidthExpanded`, `sidebarWidthCollapsed` and `sheetPanelWidth` are gone. The widths are now `--container-sidebar` (16rem), `--container-sidebar-collapsed` (4rem) and `--container-nav-sheet` (20rem) in `frontend/src/styling/tailwind.css`. Delete the three keys from your config, and set other widths in `tailwind.app.css`.

## What & why

The widths lived in config and again in Tailwind classes: `w-16`, `sm:w-80`, `xs:max-w-80` and `sm:left-16` in `nav-buttons.tsx` and `nav-sheet.ts`. A width changed in config moved the spacer beside the bar, and the nav sheet stayed where it was. The variables are the one place now: the classes read them as `w-sidebar-collapsed`, `w-nav-sheet` and `max-w-nav-sheet`, and `sidebar-nav.tsx` sets its inline widths from them.

## Blast radius

Every app: its config still has the three keys, so `satisfies RequiredConfig` fails to typecheck until they go. An app that kept the default widths has nothing else to do. No database or cache change.

## Run

No script: manual.

## Manual steps

1. In `shared/config/config.default.ts`, make `theme.navigation` read `{ sidebarTextLabels: <your value> }`.
2. If your app set widths other than 16rem, 4rem and 20rem, add them to `frontend/src/styling/tailwind.app.css` as `@theme { --container-sidebar: …; --container-sidebar-collapsed: …; --container-nav-sheet: …; }`.
3. In app code that read one of the keys, use the variable: `var(--container-nav-sheet)` in a style, or `w-sidebar`, `w-sidebar-collapsed` and `w-nav-sheet` as classes.
4. A pinned copy of `nav-sheet.ts`, `nav-buttons.tsx`, `sidebar-nav.tsx` or `app-nav.tsx` takes upstream's edit of those classes and inline widths.

## Verify

```sh
pnpm check
```

Run `pnpm dev` and sign in: the nav bar is as wide as before, and a nav sheet opens flush beside it.
