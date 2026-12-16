---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: UploadDashboard, uppy-styles, upload_multiple, @uppy/dashboard, @uppy/audio
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, f3185874) -->

# Upload panel replaces the Uppy Dashboard

An app adds `@uppy/thumbnail-generator` to `frontend/package.json` and removes `@uppy/dashboard` and `@uppy/audio`.
Its own code that renders `UploadDashboard`, imports `uppy-styles` or `uppy.css`, or reads `c:upload_multiple.text`
moves to `UploadPanel` or drops the reference.

## What & why

The upload dialog and the BlockNote file panel render `UploadPanel` from `modules/common/uploader/upload-panel.tsx`,
built on Uppy's headless hooks: the Dashboard's look and its CSS overrides could not match the app's interface.
`upload-dashboard.tsx`, `uppy-styles.ts` and `uppy.css` are deleted, audio is recorded by `use-audio-recorder.ts`, and
rows show thumbnails from `@uppy/thumbnail-generator`. `useUppyUpload` returns `{ upload, uploadData }`.

## Blast radius

Breaking for every app: the upgrade leaves `frontend/package.json` alone, and the typecheck reports the missing
`@uppy/thumbnail-generator`. No schema, API or cache change. An app whose uploader code matches the template needs only
the dependency change.

## Run

No script: manual.

## Manual steps

1. `pnpm -C frontend add @uppy/thumbnail-generator@^6.0.1` and `pnpm -C frontend remove @uppy/dashboard @uppy/audio`.
2. Replace a render of `UploadDashboard` of your own with `<UploadPanel uppy={uppy} plugins={plugins} />`, and pass `cropOnPick` where one picture is cropped and uploaded in one step.
3. Delete imports of `uppy-styles` and `uppy.css`, and any use of the `c:upload_multiple.text` key.

## Verify

```sh
pnpm install
pnpm check
```
