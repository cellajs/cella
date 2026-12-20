---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: BackButton, SourceButtons, usableSources, onBack, onCrop, isPassedEndRefusal, useAudioRecorder, useUppyUpload, share.last_day, share.with_anyone, share.people_with_access, use_recording, use_image, use_video, retake, capture_failed, files_summary
---
<!-- review:unreviewed -->

# Share and upload dialogs pick with segments, and a closed upload dialog keeps its files

An app's own copy of `share-link-form.tsx` takes `share(shareEndsAt: string | null)`, and `isPassedEndRefusal` is gone.
The uploader's panels take no `onBack`: `BackButton` and `SourceButtons` give way to `SourcePicker`, `useAudioRecorder`
takes the callback that gets each recording and its levels, its `start` takes the microphone `useMicrophone` opens,
and `useUppyUpload` answers `{ uppy, plugins }`. `usableSources` is the hook `useUsableSources`. `UploadOptions` loses
`description`. `UploadFileRows` takes `onOpen` in place of `onCrop`. The locale keys of the old share and capture steps
are gone, `capture_failed.text` with them, and so is `files_summary`: the queue names its count and size no more.

## What & why

Both dialogs pick through a `SegmentedControl`: who opens the link, and where files come from. The share's end is a
Calendar in a popover, each choice applies as it is made, and the description shows only an ended share. A capture or
recording joins the queue at once, and the restriction note is the dialog description (`restrictionNote`). An upload
that passes `keepId` keeps its queue through a close: `useKeptFileCount` counts it, and `UnsavedTitle` marks the title.
An avatar's crop hides the sources view and never unmounts it, so a screen share, the camera, a recording and a typed
link carry on under it. A queued picture, clip, recording, PDF or text file opens from its name in the attachment viewer
over the upload dialog (`openQueuedFiles`), whose header takes Remove through the viewer's `actions`. A recording also plays in its row. A stream that fails or ends shows a card in the
capture view that starts it again.

Picking Audio opens the microphone: a grey waveform rolls what it hears, and a menu picks the input when the browser
has two or more and remembers it (`microphoneId` in the UI store). A recording draws its waveform as it goes, says so
when three seconds pass without sound, and its row keeps the bars after its length, cut in the middle when they outrun
the row, and fills them as it plays. A queued file
shows its picture in a 16:9 slot at the row's full height. The dialog keeps the height its camera view needs
(`upload-dialog-height`): a switch of sources keeps its size. The actions of the queue and the crop stay
at its foot while it scrolls (`pinned-actions`). Until the first file, each source fills the dialog with a stage and
puts its controls under it (`SourceStage`). After it, Files, Audio and Link sit in one muted band of one height above
the queue, and the files band marks its drop zone with a 2 px dash from `sm` up. A phone offers no Screen and stacks
each source's icon above its label.

A batch joins the queue on top in the order it was picked, which Uppy's file state keeps. A new row opens its slot and
glows once. The first file folds the source's stage into its band, and a recording or a capture travels from its source
into its row (`useQueueLanding`). A drag of files draws one frame with their count over the source and the queue, or
over the queue alone while a recording or a capture runs.

## Blast radius

Breaking for an app that forked the share form or the uploader's panels; raak and tracy fork `share-link-form.tsx`.
An app that kept the template's files needs no change. No schema, API or cache change.

## Run

No script: manual.

## Manual steps

1. In a forked `share-link-form.tsx`, take the template's segmented form, keep the app's own `share` answer, and type `share` as `(shareEndsAt: string | null) => Promise<unknown>`.
2. Drop `meta: { suppressGlobalErrorToast: isPassedEndRefusal }` from an app's share mutations: the schema refuses an end that has passed.
3. Replace `share.last_day`, `share.end`, `share.with_anyone` and `share.people_with_access` with `share.until`, `share.no_end`, `share.who_anyone` and `share.who_people`.
4. In a forked uploader panel, drop `onBack` and `BackButton`, pass `uppy` to `ScreenPanel`, and pass each view `hasFiles`, which picks its stage or its band. A forked `UploadPanel` reads its sources from `useUsableSources`, renders the crop beside a hidden `SourcesView`, and passes `UploadFileRows` an `onOpen` that calls `openQueuedFiles`.
5. In a forked `AudioPanel`, open the microphone with `useMicrophone`, pass it to `start`, and hand each recording's levels to `keepRecordedLevels` before `uppy.addFiles`.
6. Replace `capture_failed.text` with the start card keys: `camera_failed`, `no_screen_chosen` and `sharing_stopped`.
7. Give an app's own upload dialog the classes `upload-dialog-height flex flex-col sm:max-w-2xl`.
8. Give an app's own `openUploader` a `keepId` per place where a close should keep the files, and pass `keptCount` as the `badge` of its button.
9. In a forked source panel, mark the waveform or picture a file is made from with `data-live-source`, set to the Uppy source of the files it adds. A forked `SourcesView` calls `useQueueLanding` with its view slot and a flights layer.

## Verify

```sh
pnpm check
```
