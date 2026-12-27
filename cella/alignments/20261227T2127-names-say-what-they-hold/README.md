---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: baseApp, lazy-full-html, core/error, lib/error, utils/sql, utils/console, helpers/select, batched-update, prepared-mutation
---
<!-- review:unreviewed -->

# Files and exports take the name of what they hold

The upgrade applies this alignment's rename table to the app's files and to its last upgrade point before it merges: 25 names. Left to the app: imports of files whose old name is too general for a table (`#/core/error`, `#/utils/sql`, `#/utils/console`), `baseApp` from `#/routes`, and `BlockNoteFullHtml` from `lazy-full-html`.

## What & why

Many template files had a general name (`error.ts`, `helpers.ts`, `app.ts`) or one that no longer fit, so a search or an editor tab did not say what they hold. Each now carries the name of its main export. A SQL condition ends in `Where`, and two exports no longer share one name: `LazyBlockNoteFullHtml` loads `BlockNoteFullHtml`, and `apiApp` is the `baseApp` with its routes.

## Blast radius

Every app that imports one of these files, mostly `AppError` from `#/core/error`. Signatures and behavior stay the same. No schema, API or cache change.

## Run

No script: the upgrade applies `renames.json` and commits the result on the upgrade branch with the trailer `Cella-Renames`. To apply the table outside an upgrade:

```sh
pnpm cella align rename 20261227T2127-names-say-what-they-hold           # report only
pnpm cella align rename 20261227T2127-names-say-what-they-hold --write   # apply to the tracked files
```

## Manual steps

The typecheck lists each import to repoint, except a path in a `vi.mock` call.

1. Backend: `#/core/error` is `#/core/app-error`, `#/lib/error` is `#/lib/error-handler`, `#/utils/sql` is `#/utils/text-search-where`, `#/utils/console` is `#/utils/spinner` and `#/db/create-connection` is `#/db/create-pg-connection`.
2. Backend: `#/modules/organization/helpers/select` is `#/modules/organization/helpers/organization-defaults`.
3. Middlewares: `app` from `#/middlewares/app` is `requestMiddlewares` from `#/middlewares/request-middlewares`, and `#/middlewares/logger` is `#/middlewares/request-logger`.
4. Tests: `baseApp` from `#/routes` is `apiApp`. `baseApp` from `#/server` stays.
5. Email templates: `i18n` from `../i18n` is `emailI18n` from `../email-i18n`.
6. Yjs tokens: the backend's `signYjsToken` is `issueYjsToken` from `#/modules/yjs/helpers/issue-yjs-token`. `signYjsToken` in `shared/documents/yjs-token` stays.
7. Frontend: `BlockNoteFullHtml` from `~/modules/common/blocknote/lazy-full-html` is `LazyBlockNoteFullHtml`. The one in `full-html` stays.
8. Frontend: `~/query/writes/batched-update` is `~/query/writes/send-queued-updates`, and `~/query/writes/prepared-mutation` is `~/query/writes/with-variables-from`.
9. Frontend: `~/modules/me/helpers` is `~/modules/me/fetch-and-set-me`, and `~/modules/seen/helpers` is `~/modules/seen/seen-channel`.
10. Shared: `shared/bundle/tables` is `shared/bundle/spreadsheet-csv`, and `shared/testing/entity-hierarchy` is `shared/testing/test-entity-hierarchy`.

## Verify

```sh
pnpm check
git grep -nE "#/(core|lib)/error'|#/utils/(sql|console)'|writes/(batched-update|prepared-mutation)'" -- backend frontend   # prints nothing
```
