---
breaking: true
clientCacheBump: false
caughtBy: compiler
---
<!-- review:unreviewed -->

# Values the API and its clients share are in `shared/api-constants`

`shared/release-header` and `shared/passkeys` are deleted, and the request limits left `shared/sync/sync-pace`. An app imports `releaseHeader`, `requestIdHeader`, `passkeyAlgorithms`, `pageSizeCap`, `batchUpdateMax`, `batchDeleteMax`, `inviteBatchMax`, `presignBatchMax` and `seenBatchMax` from `shared/api-constants`.

## What & why

Two files held one constant each, `sync-pace` held limits of invites and presigning, and the frontend wrote `x-request-id` by hand. One file now holds the plain values the API and a client must agree on. `sync-pace` keeps `userReadFraction`, `backgroundTierMs` and `streamPingMs`. Names and values are unchanged.

## Blast radius

An app with its own batch update route or its own use of `pageSizeCap`. No database, wire or cache change.

## Run

No script: manual. Step 1 holds a command that rewrites the paths.

## Manual steps

1. Caught by the compiler. Rewrite the app's imports from the repo root, then run `pnpm lint:fix` for the import order:

   ```sh
   git grep -lE "shared/(sync/sync-pace|release-header|passkeys)['\"]" -- backend cdc frontend yjs | xargs perl -pi -e '
     s#shared/(release-header|passkeys)(?=[\x27"])#shared/api-constants#g;
     s#(import \{ (?:(?:pageSizeCap|(?:batchUpdate|batchDelete|inviteBatch|presignBatch)Max)(?:, )?)+ \} from .)shared/sync/sync-pace#$1shared/api-constants#g;'
   ```

2. Caught by the compiler. Split an import that takes both a moved and a kept name from `shared/sync/sync-pace`.
3. Caught by the compiler. Import `seenBatchMax` from `shared/api-constants` where code read it from `shared`.
4. Caught by the compiler. Import `requestIdHeader` from `shared/api-constants` where code read it from `#/middlewares/request-id`.

## Verify

```sh
! git grep -nE "shared/(release-header|passkeys)['\"]" -- backend cdc frontend yjs
pnpm check
```
