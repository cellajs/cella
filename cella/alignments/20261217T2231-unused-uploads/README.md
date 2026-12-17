---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: findExistingAttachmentKeys, publicCDNUrl, publicKeyOf, uploadTemplates, templateId, bucketName
---
<!-- review:unreviewed -->

# An upload no row names is deleted

A file uploaded after this release goes once it is older than `retention.unusedDays` and no row names it. Rows name a file in `thumbnailUrl` or `bannerUrl` of a user or channel, or in a product table's `bucketName` and `keys`. A column of the app's own that holds a storage key or public URL has to take one of those shapes.

## What & why

A picture in a form nobody saved stayed stored for good, outside every quota. An upload token now schedules one check a day per uploader and bucket, the `unused-uploads` queue. It lists the uploader's prefix and deletes what no row names. Tombstones and exports count as naming their files. System uploads, such as newsletter images, are never checked.

`findExistingAttachmentKeys` is `findNamedFileKeys` in `entities-queries.ts`, over every product table that stores files.

## Blast radius

Apps that store an uploaded file's key or URL in a column of their own. Files uploaded before the release stay. No database change: the release creates the queue.

## Run

No script: manual.

## Manual steps

1. List the app's own columns that hold a storage key, a public URL or a list of either.
2. Move each to the image columns or to `bucketName` and `keys` on a product table, or give its upload template `systemAdminOnly`.
3. Replace `findExistingAttachmentKeys` with `findNamedFileKeys`.

## Verify

```sh
grep -rnE "(Url|keys?|image|logo|cover)\w*: (varchar|text|jsonb)\(" backend/src/modules --include=*-db.ts
pnpm check
```

Every match that holds an uploaded file is one of the shapes above. A file deleted by mistake stays an earlier version in its bucket for `retention.backupDays`.
