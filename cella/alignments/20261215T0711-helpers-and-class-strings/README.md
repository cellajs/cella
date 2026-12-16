---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: exportDate, formatCount, spotlightLift, hintFadeOut, getMemberStatIcon, getDeclaredBundleSection, getChannelReader
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, 017070df) -->

# Helpers changed shape, and shared class strings are CSS utilities

`copyToClipboard(text)` takes the clicked element, `preloadLazyComponent(X)` is `X.preload()`, `<Themer />` is `initThemer()`, and the `get<X>` accessors of `~/lib/entity-modules` are fields of `getProductModule(type)` and `getChannelModule(type)`. Exported class strings such as `spotlightLift` and `hintFadeOut` are the CSS utilities `spotlight-lift` and `hint-fade-out`. The codemod already renamed `preloadableNamed`, `reportCriticalError`, `withoutRecentSearch`, `PlacementGrant` and `ResolveRowHomeOptions` and moved the date imports to `~/utils/format-date`.

## What & why

Each helper takes the shape its callers needed: the copy confirmation announces next to the element, a lazy component preloads itself, a module's parts are read from its registration. A class string shared across files is a utility in `tailwind.css`. Three outputs change without a compiler error: a CSV date cell writes a 24-hour clock, `formatCount` writes "1.5K" in English, and `dateShort(date, 'day')` answers "today" for today.

## Blast radius

App code that copies to the clipboard, preloads lazy components, reads module accessors, imports a class string, formats dates or counts, or reports handled errors. Snapshot or text tests of dates and counts change. No database or cache change.

## Run

No script: manual.

## Manual steps

1. `copyToClipboard(text)` is `copyToClipboard(text, event.currentTarget)`, and the caller drops its own `announce(..., t('c:copied'))`.
2. `preloadLazyComponent(X)` is `X.preload()`, `usePreloadLazyComponents(list)` is an effect that calls `.preload()` on each, and a type that named a `LazyExoticComponent` reads `ComponentType & { preload: () => Promise<void> }`.
3. `tileTones[tone].dot` is `<StatusDot variant={tone} pulse={false} />` from `~/modules/common/status-dot`, and `tileTones[tone].text` is `tileTones[tone]`.
4. `getMemberStatIcon(t)`, `getVisitorView(t)`, `getProductPageRoute(t)` and `getDeclaredBundleSection(t)` are `getProductModule(t)?.memberStatIcon`, `.visitorView`, `.pageRoute` and `.bundleSection`, in a test mock of `~/lib/entity-modules` too.
5. `getChannelReader(t)`, `getChannelProductRoute(t)` and `getDeclaredChannelBundleSection(t)` are `getChannelModule(t)?.readOne`, `.productRoute` and `.bundleSection`; `onFrontendModuleRegister` is gone.
6. A pinned `main.tsx` calls `initThemer()` from `~/modules/shell/themer` where it rendered `<Themer />`.
7. Replace an imported class string by its class and drop the import: `spotlightLift` is `'spotlight-lift'`, `spotlightLiftRow` `'spotlight-lift-row'`, `hintFadeOut` `'hint-fade-out'`, `hintFadeIn` `'hint-fade-in'`, `glassClass` `'glass'`, `menuColumnsClass` `'menu-columns'`, `sidebarStickyRowClass` `'sidebar-sticky-row'`.
8. `segmentClassName`, `tabNavItemClass`, `TabNavLabel`, `sidebarLeafClass`, `inputClass` and `jsonViewerTheme` are file-local or gone; `RowExpandToggle`, `expandRowLinkClass` and `handleExpandKeys` are one `ExpandRow` that wraps the row.
9. `ComboboxPrimitive` from `~/modules/ui/combobox` is `import { Combobox as ComboboxPrimitive } from '@base-ui/react/combobox'`, and `createPopoverHandle` from `~/modules/ui/popover` is `PopoverPrimitive.createHandle` from `@base-ui/react/popover`.
10. `withSpan` and `startSyncSpan` are `tracer.startActiveSpan` and `tracer.startSpan` from `~/lib/otel`; a test mock of `~/lib/tracing` names `reportHandledError`, whose monitoring half is `captureHandledError`.
11. `toWsUrl(appConfig.yjsUrl)` is `appConfig.yjsUrl`, and `cleanUrl` is gone.
12. `alertStore`'s `downAlert` and `setDownAlert` are `useServerDown()` and `serverDownStore.getState().setDown()` from `~/lib/server-down-store`.
13. The option `grants` of placement lists and tab navs is `allowedActions`; the codemod renamed it where `loadChannelTabActions` fills it.
14. `dateStamp` (the codemod's name for `exportDate`) writes a 24-hour clock: a test that expects a 12-hour CSV date, a lowercase `k` from `formatCount` or a month for today from `dateShort(date, 'day')` changes.
15. `useMeasure`'s `ref` is a callback ref: code that read `ref.current` reads the hook's measured values.
16. The hotkey listener sits on the window: a key that a document-level handler prevents is no shortcut. Check the app's own hotkeys.
17. Optional: outside React, `useDevtoolsStore.getState()` is `devtoolsStore.getState()`; `<XContext.Provider value>` is `<XContext value>`, `useContext(X)` is `use(X)`, and `LegalDialogNavProvider` is `LegalDialogNavContext`.
18. Optional: an app file that exports a Zustand store is named `<name>-store.ts`, as the template's stores now are.

## Verify

```sh
! git grep -nE "preloadLazyComponent|usePreloadLazyComponents|getMemberStatIcon|getDeclaredBundleSection|getChannelReader|spotlightLift|hintFade(In|Out)|glassClass" -- frontend/src
pnpm check
```
