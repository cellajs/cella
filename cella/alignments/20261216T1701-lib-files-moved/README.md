---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: lib/app-update, lib/idle-takeover, lib/channel-route, lib/nav-transition, lib/init-favicon-badge, lib/text-editing-observer, lib/viewport-observer, query/connectivity, query/stale-release
---
<!-- review:unreviewed -->

# Eleven frontend files moved out of `lib` or into it

`~/lib/channel-route` is `~/modules/entities/channel-route`, and the types `ChannelRoute` and `ProductLocation` come from `~/lib/entity-modules`. Ten files that apps rarely import moved too.

## What & why

`lib/` holds what works underneath `query/` and the modules, and imports neither. `channel-route` reads the query cache and the route config: it joined `modules/entities/`. `nav-transition` is router state (`~/routes/-nav-transition`). `init-favicon-badge`, `text-editing-observer` and `viewport-observer` serve `main.tsx` alone (`~/modules/shell/`). `connectivity` is part of the API transport (`~/lib/connectivity`), and `stale-release` is part of `app-update`. The service worker and the page's side of it have a folder of their own, `~/service-worker/`: `sw`, `sw-messages`, `app-update` and `idle-takeover`.

## Blast radius

Breaking for app code that imports one of these files, most often `channel-route` for a link to a channel. The app-owned `routes-config.app.tsx` imports it too. No database, wire or cache change.

## Run

No script: manual. Step 1 holds a command that rewrites the paths.

## Manual steps

1. Caught by the compiler, except in a `vi.mock` path. Rewrite the app's imports from the repo root:

   ```sh
   git grep -lE "~/(lib/(app-update|idle-takeover|channel-route|nav-transition|init-favicon-badge|text-editing-observer|viewport-observer)|query/(connectivity|stale-release))['\"]" -- frontend/src | xargs perl -pi -e '
     s#~/lib/channel-route(?=[\x27"])#~/modules/entities/channel-route#g;
     s#~/lib/nav-transition(?=[\x27"])#~/routes/-nav-transition#g;
     s#~/lib/(init-favicon-badge|text-editing-observer|viewport-observer)(?=[\x27"])#~/modules/shell/$1#g;
     s#~/query/connectivity(?=[\x27"])#~/lib/connectivity#g;
     s#~/query/stale-release(?=[\x27"])#~/service-worker/app-update#g;
     s#~/lib/(app-update|idle-takeover)(?=[\x27"])#~/service-worker/$1#g;'
   ```

2. Caught by the compiler. Import `ChannelRoute` and `ProductLocation` from `~/lib/entity-modules`.
3. Not caught. An app file in `lib/` that imports `~/query/` or a module moves to the module that uses it.
4. Not caught. An app's own edits in `lib/sw.ts` belong in `service-worker/sw.ts`, and `swSrc` in a pinned `vite.config.ts` names that path.

## Verify

```sh
! git grep -nE "~/(lib/(app-update|idle-takeover|channel-route|nav-transition|init-favicon-badge|text-editing-observer|viewport-observer)|query/(connectivity|stale-release))['\"]" -- frontend/src
pnpm check
```
