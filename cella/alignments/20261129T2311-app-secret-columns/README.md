---
breaking: false
clientCacheBump: false
grep: secretColumns, secretLookingColumns, appSecretColumns, appSecretLookingColumns
---

# The app's secret columns have a file of their own

An app that listed its own tables in `backend/src/db/secret-columns.ts` moves those entries into `appSecretColumns` and
`appSecretLookingColumns` in `backend/src/db/app-secret-columns.ts`, reverts `secret-columns.ts` and
`backend/tests/security/response-secrets.test.ts`, and pins the new file.

## What & why

`secret-columns.ts` spreads the app's two maps last into `secretColumns` and `secretLookingColumns`. Response
schemas, log redaction and the CDC row image follow, and `SecretColumnsOf` types the omission of an app's column as of
the template's. An app entry for a table the template lists is a type error (TS2783). `response-secrets.test.ts` finds
each registry table by name in the `*-db.ts` files, so an app's table needs no import there.

## Blast radius

Not breaking: a new file, empty in the template, and an app that never edited the registry gets the same registry. No
lens, database or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. Move each table the app added to `secretColumns` into `appSecretColumns`, and each it added to `secretLookingColumns` into `appSecretLookingColumns`, with their comments.
2. Revert `backend/src/db/secret-columns.ts` and `backend/tests/security/response-secrets.test.ts` to the template's text.
3. Add `backend/src/db/app-secret-columns.ts` to `pinned` in `cella/cella.config.ts`.
4. An entry for a column the app added to a template table fails with TS2783 in `secret-columns.ts`: such a column stays an edit of `secret-columns.ts`.

## Verify

```sh
pnpm --filter cdc exec vitest run src/tests/secret-columns.test.ts
pnpm --filter backend exec vitest run tests/security/response-secrets.test.ts
pnpm check
```
