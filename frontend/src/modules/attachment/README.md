<!-- review:unreviewed -->
# Attachment module

Attachments are organization-scoped file uploads (images, video, audio, PDFs, or arbitrary files) split into two parts:

- **Entity row:** metadata in Postgres (`Attachment` in SDK), synced to clients through the sync engine ([Client](../../../../cella/docs/CLIENT.md), [Sync engine](../../../../cella/docs/SYNC_ENGINE.md)).
- **File bytes:** stored in S3 via Transloadit and optionally mirrored into per-user IndexedDB (`localUserDb`) for offline viewing.

## File variants

Transloadit produces up to five cloud objects per file in `keys` (`Partial<Record<BlobVariant, string>>`, with `original` always present for file attachments):

- `original`: untouched uploaded file.
- `converted`: display-ready conversion (for example HEIC to JPEG, paired with `convertedContentType`).
- `preview`: mid-size inline preview or document/video poster.
- `thumbnail`: small grid-cell image.
- `waveform`: audio amplitude JSON (cached in React Query, not IndexedDB).

Devices cache all variants except `waveform`, plus a local-only `raw` variant holding the user's untouched file before upload. Variant vocabulary lives in `BlobVariant` (`offline/attachments-db.ts`).

## Layers

| Layer | File | Responsibility |
| --- | --- | --- |
| Query | `query.ts` | Canonical flat query per org (`attachmentsCanonicalOptions`) kept fresh by sync (under `keys.list.all`, which sync patches). The table searches, filters and sorts this list on the device (`attachments-rows.ts`). `useGroupAttachments` derives upload groups (`groupId`). |
| Mutations | `query-mutations.ts` | Optimistic hooks with rollback. Mutation functions live outside hooks so persisted offline mutations replay identically after reload (`tests/attachment-replay.test.ts`). |
| Offline schema | `offline/attachments-db.ts` | Dexie table definitions resolved from the active `localUserDb`. Throws while signed out; guard with `getLocalUserDb()`. |
| Blob storage | `offline/storage-service.ts` (`attachmentStorage`) | Blob CRUD, variant fallback chains (display: `converted → original → raw`; previews: `preview → original → raw`; thumbnails: `thumbnail → preview → original → raw`), `raw` eviction once a durable variant exists, and trimming evictable blobs to the offline-files tier budget. |
| Download queue | `offline/download-queue.ts` | Per-attachment background download queue (newest first) and dedupe registry (`downloaded` stops re-fetching on list refreshes). Only `enqueue` retries `failed` rows while `attempts < downloadRetryAttempts`. Raising the offline-files tier resets `downloaded` rows to `pending`. Rows drop only on deletion (`downloadQueue.remove`). |
| Download service | `offline/download-service.ts` | Started in `~/modules/shell/offline-services.ts`. Enqueues list-query attachments once `hasCloudFile` is true (offline uploads enter when keys link). Downloads variants for the active tier: previews first, then display copy (`converted` else `original`, or both for text files because documents open the original), subject to `appConfig.localBlobStorage` limits. Evicts deleted attachments on local deletes, synced tombstones, or hard-delete change frames. |
| Offline files | `offline/offline-files-store.ts`, `offline/offline-files-preference.tsx`, `offline/offline-files-setting.tsx` | Per-user, per-device caching tier (`off`, `previews`, `recent`, `all`). Defaults to `previews` on touch devices and `recent` on desktop. Selecting a lower tier that removes cached files asks for confirmation first. |
| Upload service | `offline/upload-service.ts` | Started after `localUserDb` binds (visitors never load Uppy). Pushes `pending` local blobs to Transloadit via headless Uppy (fresh upload token per upload) every 60 s and on reconnect, then calls `linkAttachmentKeys` (or marks blobs `local-only` without cloud config). Pending file replacements call `replaceAttachmentFile` instead. |
| Cloud URLs | `file-url.ts` | Single owner of the public-vs-private branch: public returns a CDN URL from the storage key; private requests a presigned URL by attachment ID and variant (clients never submit storage keys). Always call `getCloudUrl`. |
| URL resolution | `helpers/resolve-url.ts` | `resolveAttachmentUrl` checks local blobs first, falls back to cloud URLs, and enqueues background downloads. `resolveBlockNoteFileRef` does the same after `shared/src/documents/media-ref.ts` validates the ref (attachment ID, org-scoped storage key, or asset URL; invalid refs render nothing). `resolvePreviewImageUrl` resolves only `preview`. Rows without `hasCloudFile` whose blob is absent locally are pending uploads (`helpers/pending-uploads.ts`): no presign is requested, and UI indicates the device holding the file. |
| URL hooks | `hooks/use-attachment-url.ts`, `hooks/use-resolved-attachments.ts` | Single and batch React hooks managing retry-before-not-found behavior and blob-URL lifecycle cleanup. |
| Table | `table/` | Org grid (`/@{$organizationSlug}/organization/attachments`): status-badged thumbnails, inline rename, description sheet trigger, type filter, optional filename column, per-row download (local blob first, then cloud URL), bulk delete, and row-visibility seen marking. |
| Description | `attachment-description-sheet.tsx` | Collaborative BlockNote editor in a sheet backed by Yjs (fetches attachment Yjs token; backend materializes updates), with org-member mentions. Reference consumer of the template's mention-notification contract. |
| Viewer | `dialog/`, `attachment-viewer.tsx` | Full-screen dialog controlled by `attachmentDialogId` (+ `groupId`) search params via global `AttachmentDialogHandler` (deep-linkable, reload-safe, back button closes, slide navigation uses `replace: true`). Download always saves the original uploaded file. Text files render formatted (Markdown, tables, highlighted code); inline document views open full screen on phones or for oversized files. Param keys and chrome live in `dialog/params.ts`. |
| Renderers | `render/` | Lazy per-MIME renderers (pan/zoom image, waveform audio player, video, `react-pdf`, text); unsupported types show a download placeholder. |
| Export | `bundle-section.ts` | Exports attachment metadata without storage locations, plus the original file bytes even when no row embeds them. |

## Upload paths

1. **Table upload dialog:** `useAttachmentsUploadDialog` opens the shared Uppy uploader (`modules/common/uploader`; defaults: 20 files, 10 MB each, any type, webcam/screen/audio/URL-import plugins). `helpers/parse-uploaded.ts` maps Transloadit results to attachment inputs (shared `groupId` for >1 file, name without extension, variants correlated by upload ID) and creates rows via `useAttachmentCreateMutation`. Closing the dialog keeps the channel's queue alive for the browser tab's lifetime until uploaded or discarded.
2. **Editor upload dialog:** `modules/common/blocknote/uploads/editor-upload-dialog.tsx` opens from slash commands, empty media blocks, or form "Add files" controls (up to 20 files in attachment media modes). Blocks store the attachment ID, or the storage key when a public upload template stores in the public bucket (the `attachment` template stores privately). The host creates rows via `upload.persist` (usually `helpers/persist-attachments.ts`) before blocks reference them. `public-no-attachment` creates no row: it uploads one file through a public template (such as `newsletter`, system admins only, under the system prefix) and stores the storage key directly. Refs resolve via `resolveBlockNoteFileRef` with the editor's org as fallback; the carousel opens imperatively without URL params.
3. **Paste and drop:** `helpers/upload-file.ts` uploads pasted or dropped files in attachment media mode without a dialog and persists rows via the host. Single images or videos insert inline; multiple files or drops onto tiles form a grouped tile set (inline and tile layouts are toggleable on images and videos). Oversized pasted text uploads as a typed text file (code by language, Markdown, CSV for tables, plain text, or BlockNote HTML when Markdown round-tripping loses structure; Word and Google Docs use BlockNote paste parsing); "Put in" re-inlines a text file up to `putInLimits`. External image URLs insert as links, while clipboard image bytes upload as files. Uploads outlive their editor (collaborative descriptions still receive completed uploads after closing, and `beforeunload` warns while uploads run). Rejected files toast an error; orphaned rows not attached to a block are deleted immediately.

### Link cards

A link attachment has no file (`keys` is empty), stores the page title in `name`, and stores scraped metadata in `linkCard`: site, description, WebP copies of preview image and icon in the public bucket made by Transloadit, and the video player a page declares on its own site. The Link source in upload dialogs creates a link card from a web page without uploading. A file's URL imports the file; an unreadable page adds nothing.

In documents, link cards render as tiles while typed or pasted URLs stay plain text; a card with a player may also show in the text. Clicking opens the URL in a new browser tab, and the play button loads the player in a sandboxed frame without autoplay. Link cards are never signed, downloaded, or cached offline.

### Early ID generation

`onBeforeFileAdded` assigns `file.meta.attachmentId` when a file is selected. That ID keys the local blob, passes through Transloadit as `user_meta.attachmentId`, and becomes the entity row ID. Upload-status badges, `raw`-blob eviction, and deletion cleanup all look up blobs by this ID. Custom Uppy instances must pass this metadata.

Every upload path stores the raw file in IndexedDB before Tus upload. Row creation goes through the mutation. Offline uploads create optimistic rows backed by local bytes and replay as [paused writes](../../../../cella/docs/CLIENT.md#paused-writes).

## Editing images

The viewer's menu offers Crop & rotate and Annotate for JPEG, PNG, BMP, and WebP images when the user has `update` permission. Crop & rotate crops the image and turns it by 90 degrees; Annotate adds black or white labels, and pen strokes, arrows, and boxes in red, blue, or green. Both have undo and touch/keyboard support. Saving writes the edited image in its original MIME type; discarding unsaved edits prompts for confirmation.

Images waiting in an upload dialog keep their original bytes and editable vector shapes alongside the rendered file until upload. Editing a stored image replaces the stored file and flattens all annotations permanently.

## Replacing a file

Any stored file can be replaced via viewer image edits or a direct replacement request. The row keeps its ID, name, and description. Every document and tile referencing that row displays the new file. `fileReplacedAt` and `fileReplacedBy` record the replacement (shown in viewer info), and replacements emit no notifications.

The device shows the replacement immediately (online or offline), stores it like an offline upload, and submits it through the upload service with the previous file's storage key for concurrency checking. If another user replaced the file first, the server rejects the request. The device discards its local replacement, notifies the user, and displays the server's file.

Every cached local blob stores the row's replacement stamp from when it was fetched. A stamp mismatch counts as a cache miss, evicting the local blob and re-downloading the file. Blobs without a stamp are treated as never replaced.

## Statuses

- **Blob upload status:** `pending → uploading → uploaded | failed`, or `local-only` without cloud config. An upload cut off by a closed or reloaded page returns to `pending` on the next run in any browser tab. Deferred uploads retain `cloudKeys` on the blob until linked to the row (`keysLinkedAt`). `useBlobUploadStatus` feeds the thumbnail badge; downloaded blobs also carry `uploaded`.
- **Download-queue status:** `pending → downloading → downloaded | failed`.
- **Optimistic rows:** rows from `createOptimisticRow` carry `_optimistic`. `isPersisted()` (`types.ts`) gates cloud operations (presigned URLs, download queueing) on persisted rows.

## Permissions and limits

The backend enforces all security and quota boundaries:

- **Roles:** org admins have full CRUD; members can create, read, and update or delete rows they created (`shared/config/permissions-config.ts`).
- **Presigned URLs:** permission-checked and fail-closed. Requests are rejected for storage keys outside the organization prefix, external buckets, or `blob:` keys. Raster images, audio, video, and PDFs serve inline using the row's `contentType`; all other files serve as downloads (uploaded HTML never renders on the bucket host). URLs expire after two hours, bounding access after member removal or deletion.
- **Upload tokens:** signed for `<organizationId>/<userId>` only for members permitted to create attachments, capping file count and total size.
- **Create:** rejects storage keys outside `<organizationId>/<userId>` and verifies every key points to a stored object, recording its actual size.
- **Offline key linking:** `linkAttachmentKeys` is restricted to the original uploader under `<organizationId>/<userId>` while the row has no stored cloud file.
- **Replace:** requires `update` permission, storage keys under the caller's prefix, and the current file's storage key. Link cards, pending local uploads, and public-bucket files cannot be replaced.
- **Quota:** creates exceeding the tenant quota (default 100 attachments) fail with `403 restrict_by_app`.

Soft-deleted attachments keep their cloud files through the deleted-items period. When rows are purged (by nightly retention or channel/organization deletion), the deletion queue deletes their cloud files (or the entire org prefix; see [Data lifecycle](../../../../cella/docs/ARCHITECTURE.md#data-lifecycle)). Replaced files are deleted during the replace request, with the deletion queue cleaning up misses. Bucket versioning keeps deleted objects recoverable until noncurrent versions expire.

Frontend controls gate upload on unconditional `can.attachment.create` (for channels in `attachmentUploadTargets`), inline rename and description editing on `update` (otherwise read-only), and row or bulk delete on per-row `delete`.

Upload limits and accepted file types live in `appConfig.uploads`. Local caching rules (enabled flag, per-file/total caps, content-type filters, concurrency, retry delays) live in `appConfig.localBlobStorage`.
