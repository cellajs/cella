---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: linkCards, mediaAssetOrigin, guardedFetch
---

# The link cards flag and module

An app adds `linkCards` to `has` in `shared/config/config.default.ts`, and to turn the module on sets it `true` and
imports `#/modules/link-cards/link-cards-module` in its pinned `backend/src/modules.ts`.

## What & why

A new `link-cards` module turns a pasted URL into a card (`resolveLinkCard`) and copies an image into the public bucket
(`importLinkImage`), gated by `has.linkCards`. An empty `mediaAssetOrigin` now means `s3.publicCDNUrl`, and the asset
grammar accepts `jpg`, `jpeg` and `gif`. `guardedFetch` follows redirects on request (`maxRedirects`), takes
`maxBytes` and `timeoutMs`, inflates gzip, and its answer adds `url` and `body`.

## Blast radius

Breaking for every app: `has` lacks the new flag until the app adds it. No lens, database or `clientCacheVersion`
change. An app that sets its own `mediaAssetOrigin` keeps it.

## Run

No script: manual.

## Manual steps

1. Add `linkCards: false` to `has` in `shared/config/config.default.ts`, or `true` to offer link cards.
2. With the flag on, add `import '#/modules/link-cards/link-cards-module';` to `backend/src/modules.ts`.
3. An app test that stubbed `globalThis.fetch` to answer the authorization server's client metadata fetch uses `serveClientMetadataDocuments` from `backend/tests/oauth-helpers.ts`: that fetch now goes through `guardedFetch`.

## Verify

```sh
pnpm check
pnpm --filter backend exec vitest run tests/link-cards.test.ts src/lib/guarded-fetch.test.ts
```
