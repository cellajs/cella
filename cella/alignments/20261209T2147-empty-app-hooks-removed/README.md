---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: appGateExceptions, appStorageColumns, appNotificationKinds, appTablesWithoutTenant
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, 78c28fce) -->

# Four empty extension points removed

`backend/src/core/gate-exceptions.app.ts` and `backend/src/db/storage-columns.app.ts` are gone, and so are the exports
`appNotificationKinds` of `backend/src/schemas/schemas.app.ts` and `appTablesWithoutTenant` of
`backend/src/db/product-tables.app.ts`. An app deletes a copy of either file it edited and removes the two exports; an
app that filled one keeps its entries in a `// fork:` edit of the template file that read it.

## What & why

No app fills these four, and each is code every app carries. `createXRoute` takes its precondition target from the
path alone, the limiter and read sweep tests list the template's exceptions only, `storageColumnsOf` reads image
columns and an attachment's `bucket_name` and `keys`, `notificationKinds` holds the template's kinds, and
`classifyRlsTables` excuses only template tables from a `tenant_id`.

## Blast radius

Backend only, and nothing fails: the dead files and exports still compile. An app whose four are empty deletes two
exports; an unedited stub leaves with the upgrade. An app that filled one moves its entries into a `// fork:` edit. No
database, lens or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. Delete your copy of `backend/src/core/gate-exceptions.app.ts` and of `backend/src/db/storage-columns.app.ts` where you edited it; an unedited stub leaves with the upgrade.
2. Remove `appNotificationKinds` and its doc comment from `backend/src/schemas/schemas.app.ts`, and `appTablesWithoutTenant` and its doc comment from `backend/src/db/product-tables.app.ts`.
3. A filled `routesWithoutLimiter` entry becomes a `// fork:` entry of `routesWithoutLimiter` in `backend/tests/security/route-guards.test.ts`.
4. A filled `routesWithForeignIds` entry becomes a `// fork:` entry of `routesWithForeignIds` in `backend/tests/security/read-sweep.test.ts`.
5. A filled `routesWithoutPreconditions` entry becomes a `// fork:` check before `preconditionTarget(config)` in `createXRoute` of `backend/src/core/x-routes.ts`.
6. A filled `appStorageColumns` entry becomes a `// fork:` branch of `storageColumnsOf` in `backend/src/db/storage-columns.ts`.
7. A filled `appNotificationKinds` kind becomes a `// fork:` entry of `notificationKinds` in `backend/src/modules/notification/notification-kinds.ts`.
8. A filled `appTablesWithoutTenant` entry becomes a `// fork:` entry of `tablesWithoutTenant` in `classifyRlsTables` of `backend/scripts/migrations/10-rls.migration.ts`.

## Verify

```sh
git grep -n "appGateExceptions\|appStorageColumns\|appNotificationKinds\|appTablesWithoutTenant" -- backend   # no output
pnpm check
```
