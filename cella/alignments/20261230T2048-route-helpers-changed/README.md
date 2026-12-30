---
breaking: true
clientCacheBump: false
caughtBy: compiler
---
<!-- review:unreviewed -->

# Route helpers: no `withSuspense`, three functions with new arguments, plain data from a router `select`

An app's own route files drop `withSuspense` and `withSuspenseSpinner`, a page that renders `OrganizationPage` passes the row, `ReadFailed` gives way to `ErrorPlaceholder` with `onRetry`, and a `select` on a router hook returns JSON-compatible data.

## What & why

`routes/-route-utils.tsx` exports no `withSuspense` and `withSuspenseSpinner`: the router has a `Suspense` around every route, and the wrapped pages suspended on nothing. `OrganizationPage` takes `organization`, so the row is read once. `accountBeforeLoad` and `notificationLinkBeforeLoad` take `{ search, preload }` and skip their side effect under a preload. `~/modules/share/read-failed` is deleted. The router sets `defaultStructuralSharing: true`, which type-checks each `select`.

## Blast radius

Breaking for an app whose own files import one of these; the typecheck finds every site. An app that never wrapped a route component of its own and renders `OrganizationPage` only through the template's layout is unaffected. No path, database or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. `component: withSuspense(Page)` becomes `component: Page`. A page that does suspend on a read gets it awaited in the route's `loader`, or its own `Suspense` with a fallback that has the page's frame.
2. `<OrganizationPage organizationId={…} />` becomes `<OrganizationPage organization={…} />`, with the row from `useRouteOrganization()`.
3. A route file that calls `accountBeforeLoad(search)` or `notificationLinkBeforeLoad(search)` passes the `beforeLoad` arguments whole.
4. `<ReadFailed onRetry={…} />` becomes `<ErrorPlaceholder error={query.error} onRetry={…} />` from `~/modules/common/content-placeholder`.
5. A `select` the typecheck rejects returns plain data: strings, numbers, booleans, and arrays or objects of those. Narrow an `unknown` before returning it.

## Verify

```sh
pnpm check
```
