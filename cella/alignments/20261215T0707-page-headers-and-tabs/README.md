---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: data-sticky, scrollToSectionById, AvatarGroupList, inTabRow, fallbackToFirst
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, 047f62a9) -->

# Page tab navs take a `header`, sticky bars mark `data-stuck`, and ref hooks return their ref

`PageTabNav` and `LocalTabNav` take `header={{ entity }}` where they took `title` and `avatar`, and a page that passes it gives `PageHeader` `hasTabRow`. The tab route helpers (`PageTab`, `guardNavTabs`, `useNavTabRedirect` and others) come from `~/modules/common/page/tab-routes`, which the codemod puts in place. `LinkTabNav` requires `activeId`, a sticky bar sets `data-stuck` while stuck, `useMatchHighlight`, `useStuck` and `useFittingChips` return the ref they took, and `AvatarGroup` splits its own children.

## What & why

From `xl` the `line` page header moves its title into the tab row; the tab nav needs the header's content to render it there, and `PageHeader` needs `hasTabRow` to leave it out. A hook that owns a ref returns it, so a caller cannot pass the wrong element. The sticky attribute and the scroll-spy ids are strings the compiler does not check.

## Blast radius

An app with its own entity pages, tab navs, sticky bars, section links, match highlights or avatar groups, and an app that forked `page/header.tsx`, `tab-nav-shell.tsx` or `tab-nav.tsx`. No database or cache change.

## Run

No script: manual.

## Manual steps

1. `<PageTabNav title={c.name} avatar={c} ... />`, and `LocalTabNav` alike, take `header={{ entity: c }}`, which the codemod writes for that plain form; with a subline, a name suffix or a panel, build `const header = { entity, subline, nameEnd, panel }`.
2. A page that passes `header` to its tab nav passes `{...header} hasTabRow` to `PageHeader`, else from `xl` the title shows twice; `inTabRow` is `hasTabRow`, and `useTitleInTabRow` and the tab nav's `lead` and `panel` are gone.
3. An app that forked `page/header.tsx`, `tab-nav-shell.tsx` or `tab-nav.tsx` takes the template's smaller files and re-applies only what the `header` prop does not cover.
4. `PageHeader` drops `typeLabel`, `PageCover` requires `url` (`string | null`), and a panel wrapper beside the header drops its `p-2` (`pageHeader !== 'line' && 'p-2'`).
5. A copy of `user/user-profile.tsx` drops the badge class `pageHeader === 'line' ? 'size-6' : 'sm:size-8'`.
6. `LinkTabNav` marks only the tab `activeId` names and requires it: `fallbackToFirst={...}` becomes `activeId={...}`. `useNavTabRedirect(parentRouteId, options)` is `useNavTabRedirect(parentRouteId, useTabLocation(), options)`.
7. Optional: a channel page's `ScrollReset`, `PageTabNav` and `FocusViewContainer` or `Outlet` sequence is `<ChannelPageTabs header={header} parentRouteId="..." />` from `~/modules/entities/channel-page-tabs`.
8. A copy of `tab-nav-shell.tsx` or `simple-header.tsx`: `group-data-[sticky=true]/sticky:` is `group-data-stuck/sticky:`, and a selector on `data-sticky="true"` reads `[data-stuck]`, present only while stuck.
9. `useHasScrolled()` takes `enabled`, and `const { isVisible } = useScrollVisibility()` is `const isVisible = useScrollVisibility()`, whose `reset` is `resetScrollVisibility()` from `~/hooks/use-scroll-visibility`.
10. A scroll-spy anchor id `` `spy-${id}` `` is `spyAnchorId(id)` from `~/hooks/scroll-spy`, and a section link's handler (`isModifiedClick`, `preventDefault`, `scrollToSectionById`) is `scrollToSectionOnClick(event, id)`.
11. `const ref = useRef(null); useMatchHighlight(ref)` is `const ref = useMatchHighlight()`; an element another hook also reads takes one ref callback that sets the other ref and returns the cleanup of `useMatchHighlight()`'s ref.
12. `useStuck(ref, enabled)` is `const ref = useStuck(enabled)`, and `useFittingChips(rowRef, keys, collapsed)` is `const { rowRef, ... } = useFittingChips(keys, collapsed)`.
13. `<AvatarGroup limit={n}><AvatarGroupList>{items}</AvatarGroupList><AvatarOverflowIndicator className="x" /></AvatarGroup>` is `<AvatarGroup limit={n} overflowClassName="x">{items}</AvatarGroup>`.

## Verify

```sh
! git grep -nE "data-sticky|data-\[sticky=true\]|AvatarGroupList|inTabRow|fallbackToFirst" -- frontend/src
pnpm check
```
