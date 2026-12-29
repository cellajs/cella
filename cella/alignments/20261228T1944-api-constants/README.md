---
breaking: true
clientCacheBump: false
caughtBy: compiler
---
<!-- review:unreviewed -->

# Values the API and its clients share are in `shared/api-constants`

`shared/release-header`, `shared/passkeys`, `shared/embedded-session` and `shared/sync/sync-pace` are deleted. An app imports `releaseHeader`, `requestIdHeader`, `embeddedSessionHeader`, `embeddedSessionParam`, `embeddedHandoffKey`, `pageHiddenHeader`, `passkeyAlgorithms`, `pageSizeCap`, `batchUpdateMax`, `batchDeleteMax`, `inviteBatchMax`, `presignBatchMax`, `seenBatchMax`, `userReadFraction` and `streamPingMs` from `shared/api-constants`, and `backgroundTierMs` from `~/query/sync/on-screen`.

## What & why

Two files held one constant each, a third held the embedded session's two headers, query parameter and fragment key, `sync-pace` held limits of invites and presigning beside three pace values, and the frontend wrote `x-request-id` by hand. One file now holds the plain values the API and a client must agree on. Only the frontend uses `backgroundTierMs`, which is now in its `query/sync/on-screen`. Names and values are unchanged.

## Blast radius

An app with its own batch update route, or its own use of `pageSizeCap` or of a pace value. No database, wire or cache change.

## Run

No script: manual. Step 1 holds a command that rewrites the paths.

## Manual steps

1. Caught by the compiler. Rewrite the app's imports from the repo root, then run `pnpm lint:fix`, which orders the imports and merges two lines from one module:

   ```sh
   git grep -lE "shared/(sync/sync-pace|release-header|passkeys|embedded-session)['\"]" -- backend cdc frontend yjs | xargs perl -pi -e '
     s#shared/(sync/sync-pace|release-header|passkeys|embedded-session)(?=[\x27"])#shared/api-constants#g;'
   ```

2. Caught by the compiler. Import `backgroundTierMs` from `~/query/sync/on-screen` where frontend code read it from `shared/sync/sync-pace`.
3. Caught by the compiler. Import `seenBatchMax` from `shared/api-constants` where code read it from `shared`.
4. Caught by the compiler. Import `requestIdHeader` from `shared/api-constants` where code read it from `#/middlewares/request-id`.

## Verify

```sh
! git grep -nE "shared/(sync/sync-pace|release-header|passkeys|embedded-session)['\"]" -- backend cdc frontend yjs
pnpm check
```
