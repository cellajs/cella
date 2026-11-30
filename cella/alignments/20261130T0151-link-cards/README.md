---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: linkCards, mediaAssetOrigin, guardedFetch, CustomBlockType, linkCardTextMax
---

# The link cards flag and module

An app adds `linkCards` to `has` in `shared/config/config.default.ts` and imports
`#/modules/link-cards/link-cards-module` in its pinned `backend/src/modules.ts`; setting the flag `true` turns the module
on. A block schema or map of its own keyed by `CustomBlockType` gains `linkCard`.

## What & why

A new `link-cards` module turns a pasted URL into a card (`resolveLinkCard`) and copies an image into the public bucket
(`importLinkImage`), gated by `has.linkCards`. An empty `mediaAssetOrigin` now means `s3.publicCDNUrl`, and the asset
grammar accepts `jpg`, `jpeg` and `gif`. `guardedFetch` follows redirects on request (`maxRedirects`), takes
`maxBytes` and `timeoutMs`, inflates gzip, and its answer adds `url` and `body`.

The editor gains a `linkCard` block: with the flag on, an https link pasted on an empty line becomes a card, and one
undo leaves the plain link. The block is in every schema whatever the flag, so a stored card renders in every app. Every
write path checks it in `shared` (`validate-block-media-urls.ts`): a client write with an `image` or `icon` that is no
asset, a `url` that is no http(s) link or text past `linkCardTextMax` is refused, and the Yjs relay blanks it.

## Blast radius

Breaking for every app: `has` lacks the new flag until the app adds it, and an app's own `Record<CustomBlockType, ...>`
lacks `linkCard`. No lens, database or `clientCacheVersion` change: a description is a string outside the lens system,
and a bundle without the block drops it from its static render. An editor of such a bundle, open across the deploy,
removes a card it meets from the shared document until it reloads: turn the flag on in a release after the one that
ships the block. An app that sets its own `mediaAssetOrigin` keeps it.

## Run

No script: manual.

## Manual steps

1. Add `linkCards: false` to `has` in `shared/config/config.default.ts`, or `true` to offer link cards.
2. Add `import '#/modules/link-cards/link-cards-module';` to `backend/src/modules.ts` whatever the flag: with it off the
   routes answer 404, and without the import the template's `tests/link-cards.test.ts` fails the typecheck.
3. An app schema or map of its own that `satisfies Record<CustomBlockType, ...>` adds `linkCard`: `linkCardBlock()` from
   `custom-elements/link-card/link-card-block` in a frontend schema, `[]` in a slash-menu key map.
4. An editor that should make no cards with the flag on passes `excludeBlockTypes={['linkCard']}`.
5. An app test that stubbed `globalThis.fetch` to answer the authorization server's client metadata fetch uses `serveClientMetadataDocuments` from `backend/tests/oauth-helpers.ts`: that fetch now goes through `guardedFetch`.

## Verify

```sh
pnpm check
pnpm --filter backend exec vitest run tests/link-cards.test.ts src/lib/guarded-fetch.test.ts tests/security/block-media-refs.test.ts
pnpm --filter frontend exec vitest run src/modules/common/blocknote/tests/full-html-media.test.tsx src/modules/common/blocknote/tests/schema-contract.test.ts
```
