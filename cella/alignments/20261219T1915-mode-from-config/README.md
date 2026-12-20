---
breaking: true
clientCacheBump: false
caughtBy: compiler
---
<!-- review:unreviewed -->

# Services read their mode from `appConfig`, never from `env.NODE_ENV`

The env schemas of the backend, CDC and the Yjs relay no longer hold `NODE_ENV`, and `shared/service/service-env` no longer exports `nodeEnvs`: an app's own check on `env.NODE_ENV` reads `appConfig.isDevStack`, `appConfig.isDeployed` or `appConfig.mode` instead.

## What & why

Config decides per environment and env per machine, and every other check already reads `appConfig.mode`. The five boot checks on `env.NODE_ENV === 'development'` now read the new `appConfig.isDevStack`, true in the `development` and `tunnel` modes: `pnpm tunnel` runs with `NODE_ENV=development`, so a check on `appConfig.mode === 'development'` alone would stop a tunnel from migrating at start.

## Blast radius

An app whose own code reads `env.NODE_ENV` or imports `nodeEnvs`, a `// fork:` copy of a service's `main.ts` included. Package scripts and deploys keep setting `NODE_ENV`: the config builder falls back to it. No database, wire or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. Replace `env.NODE_ENV === 'development'` with `appConfig.isDevStack`, or with `appConfig.mode === 'development'` where a tunnel must not count.
2. Replace `env.NODE_ENV === 'production'` with `appConfig.isDeployed` (staging too) or `appConfig.mode === 'production'`, and `env.NODE_ENV === 'test'` with `appConfig.mode === 'test'`.
3. Drop a `nodeEnvs` import, and a `NODE_ENV` entry in `backend/src/env.app.ts` that only fed such a check.

## Verify

```sh
pnpm check
```
