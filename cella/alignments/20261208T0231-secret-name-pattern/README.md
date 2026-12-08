---
breaking: true
clientCacheBump: false
caughtBy: tests
grep: secretColumnPattern, appSecretColumns, appSecretLookingColumns
---

# Column names ending in key, code, pin, otp, pem or credentials count as secret-looking

`secretColumnPattern` in `backend/src/db/secret-columns.ts` also matches a column name ending in `key`, `code`, `pin`, `otp`, `pem`, `credential` or `credentials`. Each app column it now matches goes into `appSecretColumns` when it holds a secret, or into `appSecretLookingColumns` with its reason, in `backend/src/db/secret-columns.app.ts`.

## What & why

A column is served unless its table lists it in `secretColumns`, and the registry test (`cdc/src/tests/secret-columns.test.ts`) caught a forgotten one only when its name ended in hash, secret, jwk, token or password. An integration's `apiKey` or a stored `recoveryCode` reached responses and stream frames unnoticed. The template's own new matches are no secrets and are listed with their reasons.

## Blast radius

An app whose tables hold a column with one of the new endings: its registry test fails until it classifies each once. Runtime behaviour does not change. No lens, database or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. Run the registry test and read the columns it names.
2. A column that holds a secret (a key, a code that proves something, a PEM) goes into `appSecretColumns`: responses, logs and the CDC row image drop it from then on, and a client that read it stops getting it.
3. Any other goes into `appSecretLookingColumns` under its table, with a one-line reason.

## Verify

```sh
pnpm -C cdc exec vitest run src/tests/secret-columns.test.ts
pnpm check
```
