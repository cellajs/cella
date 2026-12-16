---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: modules/shell/with-suspense, modules/shell/use-cut-text-title, publicLayoutBeforeLoad, SkipPageEnter, page-enter-curtain
---
<!-- review:unreviewed -->

# The app shell keeps what it mounts or starts

`withSuspense` and `withSuspenseSpinner` come from `~/routes/-route-utils`, and `publicLayoutBeforeLoad` from `~/modules/shell/route-logic`. A forked `main.tsx` calls `initCutTextTitle()` and `registerWorker()`. The fade over an entered channel page is gone.

## What & why

A listener that lives as long as the page is now set up outside React: `registerWorker()` (`~/service-worker/register-worker`) left `ReloadPrompt`, which shows the toast alone, and `initCutTextTitle()` replaces `useCutTextTitle`. Route helpers moved beside the routes. The fade hid a scroll that browsers never paint and delayed each channel page by 220 ms. The app layout of a memory boot is `AppLayout` itself, so it gains the skip link and the profile sheet.

## Blast radius

Breaking for app routes that wrap a page in `withSuspense`, and for a forked `main.tsx`, `root.tsx`, `router.ts` or `app-layout.tsx`. No database, wire or cache change.

## Run

No script: manual. Step 1 holds a command that rewrites the paths.

## Manual steps

1. Caught by the compiler. Rewrite the app's imports from the repo root:

   ```sh
   git grep -lE "~/modules/shell/with-suspense['\"]" -- frontend/src | xargs perl -pi -e 's#~/modules/shell/with-suspense(?=[\x27"])#~/routes/-route-utils#g'
   ```

2. Caught by the compiler. Import `publicLayoutBeforeLoad` from `~/modules/shell/route-logic`.
3. Not caught. A forked `main.tsx` calls `initCutTextTitle()` beside the other `init*()` calls and `void registerWorker()` before the first render: without it no service worker registers.
4. Caught by the compiler. Drop `getSkipPageEnter` and `setSkipPageEnter`, and any `animate-page-enter-curtain` class, which the compiler does not see.

## Verify

```sh
! git grep -nE "modules/shell/(with-suspense|use-cut-text-title)|SkipPageEnter|page-enter-curtain" -- frontend/src
pnpm check
```
