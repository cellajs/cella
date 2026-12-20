---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: image-editor-options, getImageEditorOptions, cropOnPick, onCrop, save_crop, ImageEditor, file-editor:complete, @uppy/image-editor
---
<!-- review:unreviewed -->

# Pictures are drawn on and cropped in the attachment viewer, and Uppy's image editor is gone

`@uppy/image-editor` and its Uppy plugin are gone: a queued or stored picture takes Draw and Crop in the attachment
viewer, and an avatar's or banner's crop is `CropPanel` on the annotator in `~/modules/common/annotator`.
`uploader/helpers/image-editor-options.ts` is `image-templates.ts`, where `imageAspectRatioOf` replaces
`getImageEditorOptions`. `UploadPanel` takes `cropAspectRatio` in place of `cropOnPick`, `openQueuedFiles` takes
`editable` in place of `onCrop`, and `CropPanel` takes the picked picture and its aspect ratio. The locale key
`save_crop` is gone.

## What & why

The viewer's header offers Draw and Crop for a JPEG, PNG, BMP or WebP picture (`pictureEdit`): an edit mode with a
crop, quarter turns, labels, pen strokes, arrows, boxes and hidden areas, with undo, on a phone and by keyboard. Done
flattens them into a file of the picture's type. A queued file takes it and keeps its original and shapes for another
edit; a stored one goes through `replaceAttachmentFile`. One editor serves every crop, where Uppy's only cropped.

## Blast radius

Breaking for an app that forked the uploader's panels or names a removed symbol; an app that kept the template's files
needs no change. `'image-editor'` in `plugins` stays, as the flag that queued pictures take Draw and Crop. No schema,
API or cache change.

## Run

No script: manual.

## Manual steps

1. In a forked `uploader.tsx`, pass `UploadPanel` `cropAspectRatio={imageAspectRatioOf(request.templateId)}` from `helpers/image-templates`.
2. In a forked `upload-panel.tsx`, take the template's `cropping` state and its `CropPanel`, drop the `file-editor:complete` listener, and pass `openQueuedFiles` `editable` in place of `onCrop`.
3. In a forked `uppy-helpers.ts`, drop the `ImageEditor` import and its `uppy.use`, and import `isImageTemplate` from `helpers/image-templates`.
4. Drop `@uppy/image-editor` from the app's `frontend/package.json` where the upgrade left it, and run `pnpm install`.
5. Replace an app's own use of `c:save_crop` with `c:upload_picture` or `c:done`.
6. An app with an annotator of its own, as a screenshot editor, may build it on `useAnnotator` and the controls of `annotator-controls.tsx`: an `AnnotationLayer` holds `turns`, each shape its `unit` and each drawn one its `color` and `size`, `hide` covers an area where a blur did, and a press selects with every tool but the pen.

## Verify

```sh
pnpm install
pnpm check
```
