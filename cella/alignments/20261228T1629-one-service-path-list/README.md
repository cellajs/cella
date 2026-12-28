---
breaking: true
clientCacheBump: false
caughtBy: compiler
---
<!-- review:unreviewed -->

# `servicePaths` is the one list of service paths

`appBackendServicePaths` is no longer exported from `shared`. `servicePaths` holds the path of every service, an app's own included.

## What & why

The API's base app and the Vite proxy joined the app's own paths to the template's by hand. Both now read `servicePaths` whole. An app service with a `path` in `shared/config/config.default.ts` is proxied and mounted as before.

## Blast radius

No known app uses the name outside template files. `createBaseApp` also strips `/yjs` and `/oauth` from a request path, once, as it does `/api`. No database, wire or cache change.

## Run

No script: manual.

## Manual steps

1. Caught by the compiler. Replace `appBackendServicePaths.<name>` by `servicePaths.<name>`. For the app's own services alone, take the keys of `appBackendServices` from `shared/config-builder/service-paths`.
2. Not caught by the compiler. A route of the app under `/yjs` or `/oauth` on a `createBaseApp` app is reached with the service's own prefix in front, such as `/api/oauth/...`.

## Verify

```sh
! git grep -n 'appBackendServicePaths' -- backend cdc frontend shared yjs
pnpm check
```
