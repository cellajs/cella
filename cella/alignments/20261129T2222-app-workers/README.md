---
breaking: false
clientCacheBump: false
grep: servicePaths, processServices, serviceSecrets, UrlBearingService, mountedPrefixes
---

# An app's worker of the backend's bundle is declared once

An app that added a worker of the backend's bundle by editing `service-paths.ts`, `app-config.ts`, `server.ts`,
`env-service-secrets.ts`, `main.ts`, `main.api.ts` and the dev proxy in `frontend/vite.config.ts` lists it in
`appWorkers` in `shared/src/config-builder/app-workers.ts`, gives its backend module a `worker`, reverts those files
and pins the new file.

## What & why

`appWorkers` names each worker by its `SERVICE` value, with its path and the service-bound secrets it reads. The
template derives from it what it names by hand for its own workers: `servicePaths`, each `services.<slug>.publicUrl`,
the prefixes `server.ts` strips, the dev proxy, `processServices` and `serviceSecrets`. `main.ts` starts the module's
`worker` for its `SERVICE`, and `main.api.ts` folds it under `singleVM`. The config builder refuses a worker without a
`services` entry.

## Blast radius

Not breaking: an app without a worker of its own gets an empty file and the same paths, URLs, proxy, prefixes,
services and secret readers. A top-level `<name>Url` an app added to `appConfig` goes. No lens, database or
`clientCacheVersion` change.

## Manual steps

1. List each worker in `appWorkers` under its `SERVICE` value, with `path` if it serves under one and `reads` for the service-bound secrets it reads.
2. Give the backend module that runs it a `worker`: its name, a `start` that imports the worker's code when it runs, and its `stop`.
3. Read a top-level URL the app added to `appConfig` as `appConfig.services.<name>.publicUrl`.
4. Revert `service-paths.ts`, `app-config.ts`, `server.ts`, `env-service-secrets.ts`, `main.ts`, the fold in `main.api.ts` and the proxy entry in `frontend/vite.config.ts` to the template's text.
5. Add `shared/src/config-builder/app-workers.ts` to `pinned` in `cella/cella.config.ts`.

## Verify

```sh
pnpm --filter cella-tools test
pnpm boot:check
pnpm check
```
