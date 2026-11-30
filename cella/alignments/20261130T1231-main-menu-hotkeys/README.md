---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: Alt+M, Alt + M, Alt+A, Alt + A, ControlOrMeta+K
---

# The main nav has no keyboard shortcuts

`Alt + M` (menu), `Alt + A` (account) and `Mod + K` (search) no longer open anything outside the docs. A script of the
app's own that presses one, in `cella/a11y.app.ts` or a screenshot shot, calls `openMenuSheet`, `openSearchSheet` or
`openAccountSheet` from `cella/a11y.ts`. App text that names the shortcuts goes.

## What & why

`app-nav.tsx` drops its `useHotkeys` block. The keys were shown nowhere in the interface, their letters only fit
English, and they named nav items by id, so an app without an `account` or `search` item threw on the keypress. A
keyboard reaches the nav by Tab, past the skip link. The docs keep `Mod + K` for their search, and `useHotkeys`
stays for an app's own shortcuts.

## Blast radius

Apps whose own scripts press the keys or whose own text names them. The template's openers, screenshot shots and
accessibility statement arrive changed. No cache bump, no migration.

## Run

No script: manual.

## Manual steps

1. In `cella/a11y.app.ts` and app-owned screenshot or Playwright scripts, replace a press of `Alt+M`, `Alt+A` or `ControlOrMeta+K` outside the docs with the opener from `cella/a11y.ts`.
2. Remove the shortcuts from app-owned text: onboarding, help pages, `app.json` keys, an accessibility statement the app pins.

## Verify

Run the grep terms over the app's own files; none should remain outside the docs. Then `pnpm check`.
