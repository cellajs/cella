---
breaking: true
clientCacheBump: true
caughtBy: compiler
grep: importLinkImage, importImage, readImageHeader, linkImageBodySchema, ImageAsset, LinkImageCopy, AttachmentLinkCard, linkCardTypes, fetchLink, publisher, fetchedAt, frame-src, playerUrl
generate: true
---
<!-- review:unreviewed -->

# A video link card plays the player its page declares, and Transloadit copies card pictures

The `importLinkImage` route (`/~import-image`), `importImage`, `image-header.ts` and `ImageAsset` are gone:
`copyLinkImages` in `lib/transloadit.ts` copies a card's picture and icon as WebP and returns their asset URLs.
`resolveLinkCard` returns `{ title, card }`, where `card` is the `LinkCard` a link attachment stores (`url`, `kind`,
`description`, `image`, `icon`, `playerUrl`). `kind` (`page`, `video`, `signIn`) replaces `type`, and `publisher`,
`fetchedAt`, `width` and `height` are gone. The `linkCard` block holds `kind`, `playerUrl` and `look`, and drops
`description`, `publisher`, `type`, `width`, `height` and `fetchedAt`. `frame-src` takes `https:` when `has.linkCards` is on.

## What & why

A YouTube page's head ends past 1 MB, so its card failed and the Link tab imported the page as a file. The API now reads a
page only to `</head>`, keeps the player a video page declares on its own site (`isPlayerOfPage`), and has Transloadit
download and re-encode pictures, so it reads no image bytes from other sites. A card's play button loads that player in a
sandboxed frame without autoplay; `look: 'inline'` shows the card in the text.

## Blast radius

Apps that call `importLinkImage` or `resolveLinkCard`, build link cards in their own code, or keep their own copy of
`frontendCsp`. Bumps `clientCacheVersion`, and a data migration reshapes stored link cards. A `linkCard` block in a
document keeps its old props until it is written again; a video card stored before this change shows no play badge. Card
pictures now need Transloadit keys: S3 keys alone copy none.

## Run

No script: manual.

## Manual steps

1. Run `pnpm generate -- --custom --name link_card_player`, paste this folder's `data.sql` into the new `migration.sql`, then `pnpm migrate`. An upgrade that also brings `20261223T1121-one-id` pastes it at the top of that upgrade's generated migration and adds no folder: a folder that runs after the `tenant_id` drops fails on a database with rows, where the old triggers read `tenant_id` until the side effects run.
2. Replace calls to `importLinkImage` or `importImage` with `copyLinkImages`, which returns asset URLs, and replace `ImageAsset` reads with those URLs.
3. Code that reads `resolveLinkCard` takes the title from `title` and the card from `card`. Code that builds a link attachment's `linkCard` sets `kind` and `playerUrl` (null without a player); a `linkCard` block takes `kind`, `playerUrl` and `look`. Import the card type as `LinkCard` from `link-cards-schema.ts` in place of `AttachmentLinkCard`.
4. In an app's own copy of `frontendCsp`, add `config.has.linkCards` to the condition that adds `https:` to `frame-src`.
5. Set `TRANSLOADIT_KEY` and `TRANSLOADIT_SECRET` wherever link cards should show pictures.

## Verify

```sh
pnpm generate
pnpm sdk
pnpm check
pnpm test:registry
```
