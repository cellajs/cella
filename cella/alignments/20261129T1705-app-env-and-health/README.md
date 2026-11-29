---
breaking: false
clientCacheBump: false
grep: appEnvShape, appEnvIssues, appHealthComponents
---

# The app's variables and health components have files of their own

An app that added variables or checks to `backend/src/env.ts`, or components to `backend/src/lib/health.ts`, moves them
into `appEnvShape` and `appEnvIssues` in `backend/src/app-env.ts` and into `appHealthComponents` in
`backend/src/lib/app-health.ts`, and adds both files to `pinned` in `cella/cella.config.ts`.

## What & why

`env.ts` spreads `appEnvShape` after its own variables and adds every `[name, message]` that `appEnvIssues` returns
as an issue. `health.ts` adds the components `appHealthComponents` resolves after its own, in every process.
`cella/tests/runtime-secrets.test.ts` reads `app-env.ts` with `env.ts`, so a runtime secret declared there counts as
declared. The template ships both files empty, so an app's lines leave two files the template changes often.

## Blast radius

Not breaking: an app that never edited the two files gets two empty files and the same environment and health answer.
An app's secret declared in `app-env.ts` does not join the published-secret check of tunnel mode. No lens, database or
`clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. Move the app's entries of the `env.ts` schema into `appEnvShape`, and the checks it added to the schema's `superRefine` into `appEnvIssues`, which returns each issue as its variable and message.
2. Move the components the app added to `getHealthResponse` in `health.ts` into `appHealthComponents`, which reads `env.SERVICE` to answer per process.
3. Revert `env.ts`, `health.ts` and `cella/tests/runtime-secrets.test.ts` to the template's text.
4. Add `backend/src/app-env.ts` and `backend/src/lib/app-health.ts` to `pinned` in `cella/cella.config.ts`.

## Verify

```sh
pnpm --filter cella-tools test
pnpm check
```
