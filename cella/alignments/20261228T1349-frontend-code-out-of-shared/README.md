---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: bundle/blocks-to-markdown, bundle/finish-bundle, bundle/volumes, bundle/spreadsheet-csv, shared/monitoring-dsn, sync/stx
---
<!-- review:unreviewed -->

# Code that only the frontend reads moved out of `shared`

`shared/bundle/blocks-to-markdown` and `shared/bundle/spreadsheet-csv` are in `~/modules/bundle/`, `shared/bundle/finish-bundle` and `shared/bundle/volumes` are in `~/modules/bundle/on-demand/`, and `shared/monitoring-dsn` is `~/lib/monitoring-dsn`. `stxSchema` from `shared/sync/stx` is `zStxBase` from `sdk/zod.gen`.

## What & why

`shared` holds code that two or more packages read. The browser alone builds an export. Its Markdown converter, CSV writer, volume planner and `finishBundle` joined the frontend's bundle module with their tests, and `monitoringDsn` sits beside `lib/monitoring`, its only reader. The backend and CDC stopped reading `stxSchema`, and the generated `zStxBase` describes the same field. `shared/bundle/entries`, `limits` and `manifest` stay: the API checks each volume against them.

## Blast radius

Breaking for app code that imports one of the six files, most often `tableDate` or `collectBundle` in an app's own bundle sections and their tests. Exports keep their names and behavior, except `stxSchema`. No database, wire or cache change.

## Run

No script: manual. Step 1 holds a command that rewrites the paths.

## Manual steps

1. Caught by the compiler, except in a `vi.mock` path. Rewrite the app's imports from the repo root, then run `pnpm lint:fix` for the import order:

   ```sh
   git grep -lE "shared/(bundle/(blocks-to-markdown|finish-bundle|volumes|spreadsheet-csv)|monitoring-dsn)['\"]" -- frontend | xargs perl -pi -e '
     s#shared/bundle/(blocks-to-markdown|spreadsheet-csv)(?=[\x27"])#~/modules/bundle/$1#g;
     s#shared/bundle/(finish-bundle|volumes)(?=[\x27"])#~/modules/bundle/on-demand/$1#g;
     s#shared/monitoring-dsn(?=[\x27"])#~/lib/monitoring-dsn#g;'
   ```

2. Caught by the compiler. `stxSchema` from `shared/sync/stx` is `zStxBase` from `sdk/zod.gen`, which rejects an `stx` without `fieldTimestamps`.
3. Caught by the compiler. A backend, CDC or Yjs file of the app that imports one of the moved files takes a copy of what it uses: no service imports the frontend.

## Verify

```sh
! git grep -nE "shared/(bundle/(blocks-to-markdown|finish-bundle|volumes|spreadsheet-csv)|monitoring-dsn|sync/stx)['\"]" -- frontend backend cdc yjs
pnpm check
```
