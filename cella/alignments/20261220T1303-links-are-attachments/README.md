---
breaking: true
clientCacheBump: true
caughtBy: nothing
generate: true
grep: linkCardOrgContext, pasteLinkCard, fetchStatus, linkCardFetchStatuses, addFileBlocks, setAddAt, joinsFileGroup, keys.original, linkCards
---
<!-- review:unreviewed -->

# A picture or video shows in the text or as a tile, and a link is an attachment

An attachment may hold a link in the new `linkCard` column and no file: `keys.original` is optional, and code that
needs a file narrows with `hasCloudFile`, `hasLocalFile` or `isLinkAttachment`. Image and video blocks hold `look`,
the `linkCard` block holds `attachmentId` and no `fetchStatus`, and `pasteByKind` takes no `linkCardOrgContext`.

## What & why

One rule decides where media shows. A lone pasted or dropped picture or video goes in the text (`look: 'inline'`),
several files become tiles, and a tile's menu switches a picture or video between the two. The slash menu offers
"Picture or video" and "Attachments". A web page added through the Link source of an upload dialog becomes a link
attachment and a tile; a pasted link stays text, and `link-card-paste.ts` is gone. `has.linkCards` is on by default.

## Blast radius

Breaking for app code that reads `keys.original` as always present, calls `addFileBlocks`, `setAddAt` or
`pasteByKind`, or renders `linkCard` blocks. Adds the `attachments.link_card` column and bumps `clientCacheVersion`.
Stored pictures and videos hold no `look`: those in a group show in the text.

## Run

No script: manual.

## Manual steps

1. Run `pnpm generate` for the `link_card` column, then `pnpm migrate`.
2. Narrow each read of `keys.original` the compiler flags: `hasCloudFile(keys)` for a stored file, `hasLocalFile(keys)` for one that waits on its uploader's device.
3. Skip link rows where app code opens, signs, downloads or sizes an attachment's file: `isLinkAttachment(row)` from `attachment/helpers/link-attachment`.
4. Pass a look to `addFileBlocks(editor, files, blockId, look)` and a target to `setAddAt(editor, { blockId, look })`; drop `linkCardOrgContext` from `pasteByKind`.
5. Set `has.linkCards: false` in the app's config to keep the Link source importing files only.
6. To keep stored pictures and videos of a group on tiles, write `look: 'tile'` on those blocks in the app's stored descriptions.

## Verify

```sh
pnpm generate
pnpm sdk
pnpm check
pnpm test:registry
```
