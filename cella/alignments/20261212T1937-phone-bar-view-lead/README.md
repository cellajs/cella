---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: ColumnState
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, 364a5dd2) -->

# A column state says whether a person hid a default column

`ColumnState` requires `hidesDefaultColumn`, which `useColumnVisibility` returns: an app that builds a column state by
hand adds it. `TableBarShell` takes `viewMenuLead`, `viewValue` and `viewHighlight`, which hold what a phone's bar has no
room for in the view menu.

## What & why

The view menu's dot lit for any hidden column, so a list whose columns are hidden by default showed it at rest. It now
marks a column a person hid that its definition shows. Below `sm` the view menu and the narrow search icon are ghost
buttons, the closed phone field reads `c:placeholder.search_list`, and `useStackedPin` publishes the pinned bar's height
past `display: contents` wrappers.

## Blast radius

An app that builds a `ColumnState` without `useColumnVisibility`, as a story or a table of several splits does; the
typecheck names each. Looks change on a phone in every app. No database, API or cache change.

## Run

No script: manual.

## Manual steps

1. Caught by the compiler. Where a column state is built by hand, pass `hidesDefaultColumn` from the `useColumnVisibility` it wraps, or `false` where it has no columns.
2. Optional. A control a phone's bar has no room for can move into the view menu: its rows into `viewMenuLead`, a short name of its value into `viewValue`, and a state that stays on, such as a live follow, into `viewHighlight`.
3. Not caught by the compiler. A test or script that finds the view menu's button by its text finds it by `[data-view-menu]`: a `viewValue` changes the text.

## Verify

```sh
pnpm check
```
