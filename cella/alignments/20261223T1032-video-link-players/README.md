---
breaking: true
clientCacheBump: true
caughtBy: compiler
grep: importLinkImage, importImage, readImageHeader, linkImageBodySchema, ImageAssetContentType, frame-src, playerUrl
generate: true
---
<!-- review:unreviewed -->

# A video link card plays the player its page declares, and Transloadit copies card pictures

The `importLinkImage` route (`/~import-image`), `importImage` and `image-header.ts` are gone, and `ImageAsset` holds no
`contentType`: `copyLinkImages` in `lib/transloadit.ts` copies a card's picture and icon as WebP. A stored link card and
the `linkCard` block hold `playerUrl`, the block also `look`, and `frame-src` takes `https:` when `has.linkCards` is on.

## What & why

A YouTube page's head ends past 1 MB, so its card failed and the Link tab imported the page as a file. The API now reads a
page only to `</head>`, keeps the player a video page declares on its own site (`isPlayerOfPage`), and has Transloadit
download and re-encode pictures, so it reads no image bytes from other sites. A card's play button loads that player in a
sandboxed frame without autoplay; `look: 'inline'` shows the card in the text.

## Blast radius

Apps that call `importLinkImage`, build link cards in their own code, or keep their own copy of `frontendCsp`. Bumps
`clientCacheVersion`, and a data migration writes `playerUrl: null` into stored link cards. Card pictures now need
Transloadit keys: S3 keys alone copy none.

## Run

No script: manual.

## Manual steps

1. Run `pnpm generate -- --custom --name link_card_player`, paste this folder's `data.sql` into the new `migration.sql`, then `pnpm migrate`.
2. Replace calls to `importLinkImage` or `importImage` with `copyLinkImages`, and drop reads of `ImageAsset.contentType`.
3. Code that builds a link attachment's `linkCard` sets `playerUrl` (null without a player); a `linkCard` block takes `playerUrl` and `look`.
4. In an app's own copy of `frontendCsp`, add `config.has.linkCards` to the condition that adds `https:` to `frame-src`.
5. Set `TRANSLOADIT_KEY` and `TRANSLOADIT_SECRET` wherever link cards should show pictures.

## Verify

```sh
pnpm generate
pnpm sdk
pnpm check
pnpm test:registry
```
