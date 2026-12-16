---
breaking: true
clientCacheBump: false
caughtBy: compiler
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, e1e49aa9) -->

# Upload limits move to appConfig.uploads

`appConfig.uppy.defaultRestrictions` becomes `appConfig.uploads`: replace the `uppy` block in
`shared/config/config.default.ts` with `uploads`, read `appConfig.uploads.maxFilesPerUpload` where code imported
`maxFilesPerUpload` from `shared/upload-visibility`, and pass `createUppy` the restrictions without a `restrictions`
wrapper.

## What & why

The `uppy` block named a library, and only its `maxFileSize` took effect: every uploader set its own file types and
count, and three fields held Uppy's own defaults. `appConfig.uploads` holds the four values an app decides:
`maxFileSize`, `maxFilesPerUpload`, `imageTypes` and `attachmentTypes`, and every uploader reads them. `createUppy`
takes `{ allowedFileTypes, maxNumberOfFiles }` and adds the size limits itself. A type list narrows the file picker
only: the server checks size and count.

## Blast radius

Every app, through the compiler: its `config.default.ts` holds the `uppy` block. With the values below, uploads
behave as before. An app that set its own `maxFileSize` carries it over. No database, cache or lens change.

## Run

No script: manual.

## Manual steps

1. Caught by the compiler. `shared/config/config.default.ts`: replace the `uppy` block with `uploads: { maxFileSize: 10 * 1024 * 1024, maxFilesPerUpload: 20, imageTypes: ['image/*'], attachmentTypes: ['*/*'] }`, keeping the app's own `maxFileSize`.
2. Caught by the compiler. `appConfig.uppy.defaultRestrictions.maxFileSize` becomes `appConfig.uploads.maxFileSize`, and an import of `maxFilesPerUpload` from `shared/upload-visibility` becomes a read of `appConfig.uploads.maxFilesPerUpload`.
3. Caught by the compiler. A call of `createUppy` passes `{ allowedFileTypes, maxNumberOfFiles }`, and `uploader.getState().create` takes `restrictions` with both fields; neither takes `maxFileSize` or `maxTotalFileSize`.
4. Not caught by the compiler. An uploader of the app's own that writes `'image/*'` or `'*/*'` reads `appConfig.uploads.imageTypes` or `appConfig.uploads.attachmentTypes`, so the app's type lists hold there too.

## Verify

```sh
pnpm check
```
