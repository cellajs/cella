---
breaking: false
clientCacheBump: false
grep: APP_ORIGIN, originEnvName
---
<!-- review:unreviewed -->

# The origin comes from the mode's config alone

An app drops `APP_ORIGIN` from the services in its own `cella/infra/description.app.yml` (tracy's `ingest`) and from
scripts that build or start the app: `appConfig` no longer reads it, and `shared` no longer exports `originEnvName`.

## What & why

`shared/src/config-builder/app-config.ts` no longer lets the env var `APP_ORIGIN` replace the mode's `origin`.
`frontend/vite.config.ts` no longer passes it into the browser build, and `description.yml` no longer sets
`APP_ORIGIN: '@{frontend.url}'` on each service. The engine read that value from the same config: the origin had two
sources that were equal by construction.

## Blast radius

No app code breaks: a leftover `APP_ORIGIN` sets a variable nothing reads. A local build served at another origin, such
as a scratch check on its own port, now gets its mode's origin. No database, wire or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. `cella/infra/description.app.yml`: drop `APP_ORIGIN: '@{frontend.url}'` from the `env` of each app service.
2. A script that set `APP_ORIGIN` serves the app at its mode's origin, or runs on the testbed (`DEV_PORT_OFFSET`).

## Verify

```sh
pnpm check
pnpm cella infra description --mode production
```

The printed description holds no `APP_ORIGIN`.
