---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: paramName, getCreatedChannelRoute, getNearestAncestorRoute
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, 84a1ebdc) -->

# A channel route fills two fixed params

In `frontend/src/routes-config.app.tsx`, delete `paramName` from every entry of `channelRouteConfig` and
`embeddedChannelRouteConfig`. `getCreatedChannelRoute(type, row)` is gone: call `getChannelRoute(row)`.
`getNearestAncestorRoute` takes the row alone.

## What & why

Every channel route is `/$tenantId/$organizationSlug/<type>/$slug`, and `paramName` only ever said `organizationSlug`
or `slug`, names the route files already hardcode. `buildChannelRoute` of `frontend/src/utils/channel-route.ts` now
fills those two params and walks no ancestors. `getCreatedChannelRoute` returned what `getChannelRoute` returns for an
API response. `getNearestAncestorRoute` reads `entityType` from the row and links the parent by slug when a list holds it.

## Blast radius

Every app with a channel below the organization: its route config and each call of the two functions. An app that
never added a channel does nothing. No database, cache or API change.

## Run

No script: manual.

## Manual steps

1. Caught by the compiler. `frontend/src/routes-config.app.tsx`: delete `paramName` from every entry of both maps.
2. Caught by the compiler. Replace `getCreatedChannelRoute('<type>', row)` with `getChannelRoute(row)`: a create or update response is a row it takes.
3. Caught by the compiler. Drop the first argument of `getNearestAncestorRoute('<type>', row)`.
4. Caught by the compiler. App code that read `channelRouteConfig[type].paramName` reads `organizationSlug` or `slug` from the params.
5. Not caught by the compiler. A channel route whose path names its slug param anything but `$slug` renames it, in the route folder and in the `slugParam` of its `resolveChannelBySlug` call.

## Verify

```sh
pnpm check
grep -ohE '\$[a-zA-Z]+Slug' frontend/src/routes/routeTree.gen.ts | sort -u
```

The second command prints `$organizationSlug` alone.
