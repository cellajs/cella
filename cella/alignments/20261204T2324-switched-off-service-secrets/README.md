---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: missingServiceSecrets
---

# A switched-off service needs none of its own secrets

`missingServiceSecrets` in `backend/src/env-service-secrets.ts` takes `appConfig.services` as a second argument. An app
whose own `backend/src/env.ts` calls it passes that argument. An app that switches cdc or yjs off may leave that
service's secrets out of its env.

## What & why

The env schema required `CDC_SECRET`, `YJS_TOKEN_PRIVATE_KEY` and `YJS_RELAY_SECRET` of every API process. An app with
yjs off could not start the API or `pnpm seed` without two secrets nothing reads. Each of the three now names its service
in `secretSwitches`. It is required only while `appConfig.services` has that service on, the switch its routes name in
`xEnabledBy`.

## Blast radius

Breaking only for an app that overrides `backend/src/env.ts`: its call to `missingServiceSecrets` fails the typecheck.
An app that runs cdc and yjs sees no change. No migration, lens or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. In an overridden `backend/src/env.ts`, call `missingServiceSecrets(values, appConfig.services)`.

## Verify

```sh
pnpm check
```
