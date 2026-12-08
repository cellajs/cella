---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: lazyNamed, DocsIndexComponent
---

# A route component imports its page statically, in a file per route

`frontend/src/modules/organization/route-components.tsx` is the folder `route-components/` with a file per route:
`layout`, `members`, `attachments`, `settings`, `tool` and `embedded`. A route of the app's own that imports an
organization route component names its file. `DocsIndexComponent` is gone: the docs index route renders
`DocsLandingPage`.

## What & why

A route file is a chunk of its own. A route component that loaded its page with `lazyNamed` asked for a second chunk
once the first had rendered, and the tab stayed empty until it came. One `route-components.tsx` with static imports
would join every tab's page in one chunk. Each route component has a file that imports its page statically, and
`useRouteOrganization` reads the route's organization.

## Blast radius

Frontend only. The compiler names an import from `~/modules/organization/route-components`. A module of the app's own
with lazy pages keeps working, a request later than it could. No database, lens or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. Import each organization route component from its file, such as `~/modules/organization/route-components/members`.
2. In a module of the app's own, move each route component with a lazy page to `route-components/<route>.tsx`, import the page statically and drop its `Suspense`.
3. A module with one route component keeps `route-components.tsx`.

## Verify

```sh
pnpm check
```

Open each tab of a channel page for the first time: its content follows the pending state with no empty page between.
