---
breaking: true
clientCacheBump: true
caughtBy: nothing
generate: true
grep: storeDownloadBlobWithVariant, claimUpload, modules/attachment/query, resolveAttachmentUrl, getCloudUrl
---
<!-- review:unreviewed -->

# An attachment's file can be replaced in place

`POST …/attachments/{attachmentId}/~replace-file` (`replaceAttachmentFile`) puts another file in the place of an
attachment's stored one and stamps the row's new `fileReplacedAt` and `fileReplacedBy`. An app generates the
migration, and its own code that shows or caches a file by attachment id follows that stamp: a hook through
`useCachedFileVersions`, a query through its key. `attachmentStorage.storeDownloadBlobWithVariant` takes the
attachment row and `claimUpload` the blob, where each took an id.

## What & why

The viewer's header crops a stored picture, online or offline: the device shows the new file at once and the upload
service sends it. The row keeps its id: every document that names it shows the new file. The database lets a stored
key leave `keys` only in a write that moves `file_replaced_at` later, and queues the files a row gave up in
`deleted_storage` (`replaced`). A copy on a device remembers the stamp and reads as a miss under another.

## Blast radius

Breaking for app code that shows a file by attachment id outside the template's hooks, and for tests that mock
`~/modules/attachment/query`. Adds two nullable columns to `attachments` and one to `deleted_storage`: no backfill,
and no device downloads a file again. Raises `clientCacheVersion`.

## Run

No script: manual.

## Manual steps

1. Run `pnpm generate`: it adds `attachments.file_replaced_at` and `file_replaced_by`, `deleted_storage.replaced` and the triggers in `side-effects.sql`, with no hand-written SQL. An app that takes this in one generate with [one-link](../20261219T1646-one-link/README.md) or [link-codes-and-numbering](../20261218T1404-link-codes-and-numbering/README.md) also passes `--hints "$(cat cella/alignments/20261220T1843-attachment-file-replace/hints.json)"`, with one more create hint of the same shape for each column and index drizzle asks about on a table of its own.
2. Raise the app's own `clientCacheVersion`, where it sets one.
3. In an app hook that resolves a file's URL by attachment id (`resolveAttachmentUrl`, `getCloudUrl`), add `useCachedFileVersions([attachmentId])` to the dependencies of the effect that resolves it.
4. In an app query whose data comes from a file's bytes, name the row's `fileReplacedAt` in its key.
5. Add `useCachedFileVersions: () => ''` to each `vi.mock('~/modules/attachment/query', …)` factory of a test that renders a document or a media block.
6. Pass the attachment row to `attachmentStorage.storeDownloadBlobWithVariant` and the blob to `attachmentStorage.claimUpload`.

## Verify

```sh
pnpm generate
pnpm sdk
pnpm check
pnpm test:registry
```

By hand, with two signed-in browsers on a document that shows a stored picture: crop the picture in the viewer of the
first. The second shows the cropped picture without a reload, the viewer's info names who replaced the file, and the
bucket no longer holds the old object.
