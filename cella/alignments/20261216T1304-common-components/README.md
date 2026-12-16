---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: state.dropdown, dropdowner.subscribe, removeIfCurrent, backIfCurrent, publishForm, TableBarShellProps, <Dropdowner, md:max-w-
roots: frontend
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, 79b680d8) -->

# The dropdowner has the store of the dialoger and the sheeter, and look-alike components share their prop names

The codemod renames the props (`ToolCard label` and `SimpleHeader heading` to `title`, `TableBarShell`, `EntityGridBar` and `BaseEntityGrid label` to `resource`, `DeleteForm onDelete` to `onConfirm`, `pending` to `loading`), moved files and exports (`contactFormHandler` to `openContactDialog`, `SelectParentFormField` to `ParentFormField`, `FocusView` to `FocusViewToggle`), and `dropdowner.getState().remove()` to `removeAll()`. Code that reads the dropdowner's state follows by hand.

## What & why

Dialoger, sheeter and dropdowner differed where nothing asked for it, and one press closed a dropdown and the sheet under it. All three now hold a list whose entries have an `open` flag, take the same `remove(id)`, `removeAll`, `update(id)`, `get(id)` and `drop`, and close on a path change. Forms, tiles, bars and headers that look alike take the same prop names.

## Blast radius

An app that opens dropdowns, or uses a renamed component, prop or file. The upgrade brings the template's own files. No database, wire or cache change.

## Run

After `20261215T0700-frontend-files-and-names`, which moves files to paths this one renames.

```sh
pnpm cella align run 20261216T1304-common-components                       # report only
pnpm cella align run 20261216T1304-common-components -- rewrite frontend   # apply
```

## Manual steps

1. Read `isDropdownOpen()` for `state.dropdown`: `dropdowner.subscribe(({ dropdown }) => { if (!dropdown) f() })` is `dropdowner.subscribe(() => { if (!isDropdownOpen()) f() })`.
2. Pass the id to `dropdowner.getState().get()` and as the first argument of `update()`.
3. Give a dropdown opened per row an id with the row's id, as `table-ellipsis.tsx` does (`row-dropdown-${row.id}`).
4. Pass `DraftBanner` its `publishForm` as an element; the form closes with `useOverlayClose()`, as `organization-page.tsx` does, and `ConfirmForm` needs no `onCancel` for it.
5. A prop type built on `TableBarShellProps` takes `resource` for `label`: rename it at its callers.
6. Where the type check finds no `t` after the run, add `const { t } = useTranslation()`: `TableBarButton label` and `ConfirmForm cancelLabel` take translated text.
7. Rename `name` to `label` in a sort option (`{ name: 'c:created_at', icon, value }`).
8. Split an import that takes `TableBarAction` or `ComboboxFormField` with other names: they come from `table-bar-action-button` and `combobox-form-field`.
9. Give a story that renders `<Dropdowner />` the `withApp` decorator: it closes on a path change, and reads the router for it.
10. Optional: write `sm:max-w-*` for `md:max-w-*` in a dialog's `className`. A dialog is a drawer below `sm`, so `md:` leaves it full width in between.
11. Optional: call store actions on the alias (`uiStore.getState().setMode()`), as the client state rule in `cella/AGENTS.md` says.

## Verify

Open a dropdown in a sheet and press outside it: the dropdown closes and the sheet stays.

```sh
pnpm cella align run 20261216T1304-common-components
pnpm check
```
