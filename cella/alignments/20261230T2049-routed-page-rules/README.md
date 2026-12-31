---
breaking: false
clientCacheBump: false
grep: lazyNamed, strict: false, useRouteContext, beforeLoad: async, meta: [, PageSpinner, useTabShape
---
<!-- review:unreviewed -->

# Routed pages follow seven rules, and the template has the parts for them

An app's own routed pages import their page statically, keep ids in route context, start their reads in a loader and show a pending, failed or offline read in place. The template has `ErrorPlaceholder` with `onRetry`, `DimWhileRead`, `isFirstAttempt`, `useLastShape`, `ChannelErrorComponent` and `ToolCards` for it.

## What & why

A review of every routed page in the template and four apps found the same gaps in each: a second chunk wait after the route committed, a page spinner where a frame could stand, failed reads that show nothing, rows in route context that go stale. The Routing section of `cella/AGENTS.md` states the rules now, and the template's own pages follow them. Parts two apps had written are in the template.

## Blast radius

Nothing breaks: an app page that keeps its old form still works. The steps change what a person sees while a page loads, offline and when a read fails. No path, database or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. A page or page tab that always renders when its route matches is a static import. `lazyNamed` stays for a sheet, a dialog or an editor behind a click, with a fallback that has that view's frame.
2. A channel layout's `beforeLoad` returns `{ <entity>Id }`, never the row. Pages read the row with a `useRoute<Entity>()` hook over the cache, as `useRouteOrganization` does.
3. A route's `head` is `pageHead(cachedChannelName('<type>', match.context.<entity>Id))`; a hand-built `meta` array goes. `cachedChannelName` takes an absent id: the router calls `head` on a route whose own `beforeLoad` threw, with a context that holds none.
4. An inline `beforeLoad` or `loader` in a route file moves to the module's `route-logic.ts`, and the options stand in the order the Routing section gives.
5. Each page tab route gets a `loader` that starts that tab's reads without awaiting them; a layout starts only what every tab shows.
6. A `beforeLoad` with a side effect (a toast, a store write) takes `preload` and skips the side effect when it is true.
7. A layout route component shows no page spinner: the bar, headings and row or card frames stand at once, and values wait as `Skeleton` or `pendingRows`.
8. A failed read shows `<ErrorPlaceholder error={error} onRetry={() => void refetch()} />` where its content stands. The query takes `meta: inPlaceErrorMeta()` once every view of it shows the failure.
9. A part of a page that can fail alone gets its own `Suspense` with `<ReadBoundary>` from `~/modules/common/read-state` inside it (raak: each board panel, with `key={project.id}` in place of `resetKeys`).
10. A view that reads again under a new filter, period or search keeps its last response inside `<DimWhileRead reading={…}>`; `DataTable` and `BaseEntityGrid` dim themselves.
11. tracy: `DimWhileRead` and `isFirstAttempt` come from `~/modules/common/read-state`; delete the copies in `project-tabs/dim-while-read.tsx` and `project-tabs/read-options.ts`.
12. tracy: `useLastShape(shapeKey, schema, shown)` from `~/modules/common/last-shape-store` replaces `useTabShape`; the shape key holds the project id and the value's name, the schema is that value's part of the old store schema.
13. A channel layout route sets `errorComponent: ChannelErrorComponent` from `~/modules/entities/channel-error-component` (projectcampus: delete `modules/channel-tile/channel-error-component.tsx`, and its two `access_restricted` keys in `common.app.json` unless the app keeps its own text).
14. A settings tool of the app's own in `account.settings` or `<channel>.settings` declares `preload: <Card>.preload`: the page shows a blank titled card until every card of the slot has its code.
15. A settings page the app composes itself renders its cards with `<ToolCards slot={…} tools={…} context={…} />`, which gives each card its `Suspense`, its error frame and a retry.
16. A product module's `visitorView` declared with `lazyNamed` is preloaded by the share page; nothing to do for a static one.

## Verify

Open each of the app's own routed pages three ways: with a slow network, offline without a cached copy, and with its read failing (a 500 from the API). Expect the page's frame at once, the failure where the content would stand, and no toast beside it.

```sh
pnpm check
```
