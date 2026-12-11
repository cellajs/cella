---
breaking: true
clientCacheBump: false
caughtBy: compiler
---

# The monitoring config names the address of the app's counts

`appConfig.monitoring` takes `countsUrl` beside `dsn`: add `countsUrl: ''` to `monitoring` in
`shared/config/config.default.ts`. A mode that posts the app's counts names the monitor's address there.

## What & why

The jobs service posts the app's counts to a monitor every 15 minutes when the mode's config names
`monitoring.countsUrl`, with `APP_COUNTS_KEY` from env as the bearer token. The address is the same on every
machine of an environment and holds no secret, so it lives in config beside the browser's DSN. Only the key is env.

## Blast radius

Every app, through the compiler: its `config.default.ts` lacks the field. Nothing is posted until a mode names an
address. No database, cache or lens change.

## Run

No script: manual.

## Manual steps

1. Caught by the compiler. `shared/config/config.default.ts`: `monitoring: { dsn: '', countsUrl: '' }`.
2. Not caught by the compiler. An app that reports to a monitor sets `monitoring.countsUrl` in the mode's config file, and stores `APP_COUNTS_KEY` for that environment with `pnpm cella infra env`.

## Verify

```sh
pnpm check
```
