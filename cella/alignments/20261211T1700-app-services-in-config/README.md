---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: backend-services.app, AppBackendService
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, c3a6ee55) -->

# A service's path and an app's own service are declared in `services`

In `shared/config/config.default.ts` add a `path` to the `backend`, `yjs`, `mcp` and `oauth` entries of `services`.
Move each entry of `appBackendServices` in `shared/src/config-builder/backend-services.app.ts` into the `services`
entry of the same name, then delete the file.

## What & why

A service was declared in more than one place. The four paths of the template's services were a constant in
`service-paths.ts`, beside the `enabled` flag and port each has in `services`. An app's own service had its `path`,
`reads` and `tracedRequests` in `backend-services.app.ts`, and the config builder checked that the two named the same
services.

Each `services` entry now holds everything about its service. A template service the origin serves takes a `path`,
and an entry the template does not run is the app's own service (`AppBackendServiceConfig`). `servicePaths`,
`appBackendServices` and `appBackendServicePaths` are derived from the default config. A path is the same in every
mode: the config builder refuses a mode file that sets one. The service worker takes the service paths as a build
constant.

## Blast radius

Every app: `shared/config` is app-owned, and the typecheck fails until the four entries hold a `path`. An app that
lists a service in `backend-services.app.ts` also moves it: its module's `service` name fails the typecheck until
then. An app with an empty file deletes it. No database, cache or lens change.

## Run

No script: manual.

## Manual steps

1. Caught by the compiler. In `shared/config/config.default.ts`, add `path: '/api'` to `backend`, `path: '/yjs'` to `yjs`, `path: '/mcp'` to `mcp` and `path: '/oauth'` to `oauth`, e.g. `backend: { enabled: true, port: 4000, internalPort: 4005, path: '/api' }`.
2. Caught by the compiler. In the same file, add each app service's `path`, `reads` and `tracedRequests` to its `services` entry, e.g. `ingest: { enabled: true, port: 4007, path: '/ingest', reads: ['DATA_HASH_SECRET'], tracedRequests: true }`.
3. Caught by the compiler: its `AppBackendService` import is gone. Delete `shared/src/config-builder/backend-services.app.ts`.

## Verify

```sh
pnpm check
```
