---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: sutro-audio, waveform_audio
---
<!-- review:unreviewed -->

# Audio plays in a player of its own, over a waveform the upload makes

`AttachmentRender` takes `active` on every call, and `RenderAudio` takes the attachment's `attachmentId` and `active`
beside its `src`. `CloudFileVariant` is every key of `Attachment['keys']`, `waveform` included: code that hands one to
the device store narrows it to the variants a device keeps. An app with Transloadit steps of its own adds
`waveform_audio` to draw a file's bars.

## What & why

An audio file opens in the viewer the way the recording stage draws it: its time, its waveform as the seek slider, and
the controls under it. The Sutro audio theme is gone. The upload makes the bars: the `waveform_audio` step of
Transloadit's `/audio/waveform` stores a JSON list of amplitudes under the new `waveform` key, which the viewer fetches
on open (`waveformQueryOptions`). A queued recording draws the levels it recorded, and a visitor signs the waveform
with the file.

## Blast radius

Breaking for an app that calls `AttachmentRender` or `RenderAudio` itself, or reads `CloudFileVariant`. A file uploaded
before the step, or in an app without it, plays over a flat line. The `waveform` key is optional: no migration or
cache bump.

## Run

No script: manual.

## Manual steps

1. Pass `active` to each `AttachmentRender`: whether its slide is the shown one, `true` where it renders alone.
2. Replace an app's own audio renderer on `player.style/sutro-audio` with the template's `RenderAudio`, or pass it `attachmentId` and `active`.
3. Type a variant that reaches `attachmentStorage` as `Exclude<BlobVariant, 'raw'>`, not `CloudFileVariant`.
4. In an app's own copy of `shared/config/transloadit-config.ts`, add the `waveform_audio` step after `converted_audio` and name it in the attachment's `use` list.

## Verify

```sh
pnpm sdk
pnpm check
```
