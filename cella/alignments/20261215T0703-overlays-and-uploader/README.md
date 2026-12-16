---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: keepMounted, getState().sheets, getState().dialogs, FocusTrap, useDropdownerSurface, uploader.getState
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, 41455eb1) -->

# Overlays close with `removeAll` and play their exit, and the uploader opens with `openUploader`

`dialoger.getState().remove()` and `sheeter.getState().remove()` without an id are `removeAll()`, and `keepMounted`, `unmount(id)` and `hide(id)` are gone: a closed overlay stays in `dialogs` or `sheets` with `open: false` until its exit ends. `FocusTrap` and `useSwapMorph` are gone, `useDropdownerSurface() === 'drawer'` is `useInDrawer()`, the close button lives in `modules/ui`, and `uploader.getState().create(data)` is `void openUploader(data)`.

## What & why

Every overlay plays its exit from `remove(id)`, so the stores keep a closing entry until the exit ends. Code that read `sheets` or `dialogs` as the open overlays now also sees closing ones: the compiler does not find that. The uploader is a dialog that `openUploader` opens, and the overlay lock is gone.

## Blast radius

App code that closes, reads or configures dialogs, sheets and dropdowns, traps focus, opens the uploader or uses the close button's `size`. An app that pinned a layout drops the uploader mount. No database or cache change.

## Run

No script: manual.

## Manual steps

1. A full close, `dialoger.getState().remove()` or `sheeter.getState().remove()` without an id or with `remove(undefined, opts)`, is `removeAll()` or `removeAll(opts)`.
2. Drop `keepMounted` and `open: false` from a `SheetData`, and replace `sheeter.getState().unmount(id)` and `dialoger.getState().hide(id)` with `remove(id)`.
3. Code that reads `sheeter.getState().sheets` or `dialoger.getState().dialogs` as the open overlays filters on `open`; `get(id)` finds open entries only.
4. `FocusTrap` from `common/focus-trap` is gone: a Base UI popup takes `modal="trap-focus"`, another container `onKeyDown={wrapTab}` from `~/utils/wrap-tab`.
5. `useDropdownerSurface() === 'drawer'` is `useInDrawer()` from `~/modules/common/overlay/overlay-close`, which the codemod also puts in place of `useInDropdownerDrawer`.
6. An `OverlayCloseContext` value the app provides names its surface: `drawer: true` is `surface: 'drawer'`, and any other value adds `surface: 'popup'`.
7. `useSwapMorph` from `dropdowner/swap-morph` is `useSwapFocus({ dropdownKey, content, contentRef })` from `dropdowner/swap-focus`, which moves focus only; `MorphAnchor` and `MorphTiming` are gone.
8. `dropdowner.create` throws when `triggerRef.current` is null: open a dropdown from a mounted trigger.
9. `CloseButton` takes `Button` sizes: `size="sm"` is `size="icon-micro"`, and `size="md"` is no `size` (`icon-xs`, its X now `size-4`).
10. `uiLocks`, `lockUI`, `unlockUI` and `useOverlayLock` are gone: read `useSheeter`, `useDialoger` or `useDropdowner` for whether an overlay is open.
11. `uploader.getState().create(data)` is `void openUploader(data)`, `uploader.getState().remove()` is `closeUploader()`, both from `~/modules/common/uploader/open-uploader`; `useUploader` is gone.
12. An app that pinned `app-layout.tsx` or `embed-layout.tsx` drops `const Uploader = lazyNamed(...)` and its `<Suspense>` mount.
13. `UploadHostProvider` takes no `media`, `UppyFilePanel` is `EditorUploadDialog`, `InlineUppyFilePanel`, `InlineAddFilesPanel`, `useUploadHost` and `FilePanelBridge` live inside `EditorFilePanel`, and `useUppyUpload()` takes `(request, events)`.

## Verify

```sh
! git grep -nE "\.keepMounted|keepMounted: |FocusTrap|useDropdownerSurface|uploader\.getState|useOverlayLock" -- frontend/src
pnpm check
```
