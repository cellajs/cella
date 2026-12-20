<!-- review:unreviewed -->
# Attachment module

Attachments are file uploads (images, video, audio, PDFs, anything else) scoped to an organization, in two distinct parts:

- the **entity row**: metadata in Postgres (`Attachment` in the sdk), replicated to the client through entity sync (canonical org query + SSE + range fetch)
- the **file bytes**: in S3 via Transloadit processing, optionally mirrored into a local per-user IndexedDB blob store for offline viewing.

## File variants

Transloadit produces up to five cloud objects per file, stored as one `keys` map on the row (`Partial<Record<variant, string>>`, `original` always present for a file): `original`, `converted` (e.g. HEIC→JPEG, with `convertedContentType`), `preview` (mid-size inline preview / doc-video poster), `thumbnail` (tiny grid-cell image) and `waveform` (an audio file's amplitudes as JSON, which the player draws as its bars). A device stores all but the waveform, whose levels the query cache keeps, and adds a local-only `raw`: the untouched user file, stored before upload. Variant vocabulary: `BlobVariant` in `offline/attachments-db.ts`.

## Layers

| Layer | File | Responsibility |
| --- | --- | --- |
| Query | `query.ts` | One canonical flat query per org (`attachmentsCanonicalOptions`) kept fresh by sync: the org home list, or a filtered key that sync invalidates where attachments live below the organization; the unfiltered list is a `select` on it; any other filter/sort switches to a server-filtered infinite query. `useGroupAttachments` derives upload groups (`groupId`) from it. |
| Mutations | `query-mutations.ts` | Optimistic hooks with rollback; mutation functions live apart from hooks so persisted offline mutations replay identically after reload (`tests/attachment-replay.test.ts`). |
| Offline schema | `offline/attachments-db.ts` | Schema; resolves tables from the active `localUserDb` (throws while signed out: guard with `getLocalUserDb()`). |
| Blob storage | `offline/storage-service.ts` (`attachmentStorage`) | Blob CRUD; variant fallback chains (display `converted → original → raw`, previews `preview → original → raw`, thumbnails `thumbnail → preview → original → raw`); raw-blob eviction once a durable variant exists; trimming the evictable blobs (downloads, and uploads already in the cloud) to the offline files tier. |
| Download queue | `offline/download-queue.ts` | Background caching, one row per attachment (statuses below, newest attachment first). Doubles as the **dedupe registry**: a `downloaded` row stops re-fetching on every list refresh. Only `enqueue` revives a row (`failed` while `attempts < downloadRetryAttempts`), and a larger offline files tier sends `downloaded` rows back to `pending`. Rows are dropped only when the attachment is deleted (`downloadQueue.remove`). |
| Download service | `offline/download-service.ts` | Started in `~/query/persisted-query-provider.tsx`. Enqueues every attachment appearing in a list query once its file is in storage (`hasCloudFile`): an offline upload enters on the list write that links its keys. Fetches what the device's offline files tier keeps: previews, then the file as a viewer shows it (converted, else original; both for a text file, which a document opens as uploaded) unless `appConfig.localBlobStorage` caps its size or filters out its type. The newest attachments within the tier's budget stay. Drops a deleted attachment's blobs, whoever deleted it: its own delete, a tombstone in a synced range, or a hard delete's announcement when its change frame names the row. |
| Offline files | `offline/offline-files-store.ts`, `offline-files-preference.tsx`, `offline-files-setting.tsx` | The tier a device keeps (off, previews, recent files, all files), per user and per device. The preferences panel of the account sheet shows how full it is and opens the setting in a dialog. Its slider draws what the device stores against each tier's budget; at rest it says how full the tier is and when the last file was saved, and under the pointer it explains that tier. A tier that would remove stored files asks first, any other applies at once. Until the user picks one, a touch device keeps previews and any other device keeps recent files. |
| Upload service | `offline/upload-service.ts` | Started alongside it once a user's local database is bound: a visitor never loads Uppy. Pushes local `pending` blobs to Transloadit (headless Uppy, fresh token per upload) every 60s and on reconnect, then links the stored keys to the row (`linkAttachmentKeys`) so other devices can fetch the file; without cloud config, blobs become `local-only`. A blob that waits to replace a stored file takes that file's place in the row (`replaceAttachmentFile`) where a new upload links its keys. |
| Cloud URLs | `file-url.ts` | Owns the public-vs-private branch: public → CDN URL from the key; private → presigned URL requested by attachment id + variant (the client never submits a storage key). Use `getCloudUrl`; never re-derive the branch. |
| URL resolution | `helpers/resolve-url.ts` | `resolveAttachmentUrl`: local blob first, cloud fallback, enqueues a background download. `resolveBlockNoteFileRef`: the same for editor blocks, after the media grammar (`shared/src/documents/media-ref.ts`) accepts the ref as an attachment id, a key under the document's organization or an asset URL; any other ref renders nothing. `resolvePreviewImageUrl`: the `preview` variant alone, the first page or poster a file's tile shows, a lone file's as well as a grid's. A row whose `keys.original` is still local (`hasCloudFile`) and whose file this device lacks is a pending upload (`helpers/pending-uploads.ts`): no presign, and the editor, static render, viewer and table show whose device holds it. |
| URL hooks | `hooks/use-attachment-url.ts`, `hooks/use-resolved-attachments.ts` | React bindings, single and batch (retry-before-"not found", blob-URL lifecycle). |
| Table | `table/` | Org grid (route `/$tenantId/$orgSlug/organization/attachments`): thumbnail with upload-status badge, inline rename, description cell whose editor is the sheet (double click, Enter or the hover pencil; text selectable in place), per-row download (the local blob first, else the cloud URL), bulk delete with confirmation, seen-marking via row visibility. |
| Description | `attachment-description-sheet.tsx` | `CollaborativeBlockNote` in a sheet, which fetches a Yjs token for the attachment it opens (the backend op is the Yjs materializer); organization members feed the mention menu. The description is a notification source: the fan-out reads its mentions from the stored body. It is the template's consumer of the notifications contract, the shape apps copy for their products. |
| Viewer | `dialog/`, `attachment-viewer.tsx` | Full-screen dialog driven by the `attachmentDialogId` (+ `groupId`) search params via the globally mounted `AttachmentDialogHandler`: deep-linkable, reload-safe, back button closes it; slide navigation rewrites the param with `replace: true`. Its Download saves the file as it was uploaded, whichever copy it shows. A text file shows in its format: Markdown formatted, a table as a table, code in colors. In a document it opens in its own row, and the viewer is its full screen; a phone and a file too large for the row open the viewer at once. A header toggle shows the description text as a caption; the description is edited from the table. Param keys and dialog chrome: `dialog/params.ts`, never spelled out elsewhere. |
| Renderers | `render/` | Lazy per-mime renderers (pan/zoom image, an audio player over the file's waveform, video, react-pdf, text); unsupported types show a "download to view" placeholder. |
| Export | `bundle-section.ts` | How an export writes attachments: the record without where the file is stored, and the stored original itself, which an export holds even when no row embeds it. |

## Upload paths

1. **Table upload button** → `useAttachmentsUploadDialog` opens the shared Uppy uploader (`modules/common/uploader`): max 20 files, 10MB each by default, any type, webcam / screen-capture / audio / URL-import plugins. On assembly completion `helpers/parse-uploaded.ts` turns Transloadit results into attachment inputs (shared `groupId` when >1 file, name = filename minus extension, converted/preview/thumbnail keys correlated by upload id); rows are created via `useAttachmentCreateMutation`. A close keeps the queue for the channel while the browser tab lives: the upload button counts its files, and they wait until they upload or someone discards them.
2. **Editor upload dialog** (`modules/common/blocknote/uploads/uppy-upload-panel.tsx`), opened by the slash menu's "Picture or video" and "Attachments", by an empty image, video, audio or file block and by a form's "Add files" button: in an attachment media mode it takes up to 20 files. "Picture or video" puts each in the text, "Attachments" adds tiles, and a dialog opened by a block fills that block first. The block stores the attachment id as its URL, or the cloud key when a public media mode's upload is stored in the public bucket (the upload template decides, and the `attachment` upload template stores privately). The host creates the rows (`upload.persist`, usually `helpers/persist-attachments.ts`), and a block names its row only once the row exists. `public-no-attachment` persists no row: it uploads one file through its own public template (the newsletter's `newsletter` template, system admins only, stored under the system prefix) and the block keeps the stored key. Refs resolve through `resolveBlockNoteFileRef` (`helpers/resolve-url.ts`), with the editor's organization as the fallback context; the carousel opens imperatively (no URL binding).
3. **Paste and drop** (`helpers/upload-file.ts`): files pasted or dropped into an editor in an attachment media mode upload together without a dialog, and the host creates their rows as it does for the dialog. One picture or video goes in the text; several files, or a file dropped on a tile, become tiles of one group. The menu of a picture or video on a tile switches between the two. Pasted content that would add more lines than the editor allows enters the same way, as one text file of its kind: code by its language, Markdown as Markdown, a table as CSV, plain text as text. Formatted text becomes Markdown where reading that Markdown back gives the same blocks, otherwise formatted text kept as BlockNote's own HTML; Word's and Google Docs' is read as BlockNote's paste reads it. "Put in" on the file puts it into the document as a short paste of it would have, up to `putInLimits`. A picture from another site comes in as a link line, in a paste, a drop and a file alike; a picture whose bytes the clipboard holds (a notebook's plot, "Copy image") uploads as a file. An upload outlives its editor: in a collaborative description it ends in the document all the same when the card closes or the page changes, and the page asks before a reload or a closed tab while one runs. A file that does not go in is named in a toast, and a row no block takes is deleted at once.

**Links.** A link attachment is a row without a file: `linkCard` holds what the API read of the page (its site, description, and copies of its picture and icon in the public bucket), `name` holds the page's title and `keys` is empty. The Link source of both upload dialogs makes one from a web page, at once and without an upload, and imports any other address as its file.

In a document a link is a tile among the file tiles; a link typed or pasted in the text stays text. The table, the viewer and a share show the card where a file would show, and a click opens the page in a new browser tab. Nothing signs, downloads or keeps a link offline.

**One id, minted early.** `onBeforeFileAdded` assigns `file.meta.attachmentId` when a file is picked. That id keys the local blob, rides through Transloadit as `user_meta.attachmentId`, and becomes the row id; the upload-status badge, raw-blob eviction and blob deletion with the entity all look the blob up by it. A custom Uppy instance must pass that meta.

Every path stores the raw file locally before the Tus upload. Creates go through the mutation: an offline upload leaves an optimistic row that renders from local bytes and replays as a [paused write](../../../../cella/docs/SYNC_ENGINE.md#paused-writes).

## Editing a picture

The viewer's header offers Draw and Crop for a JPEG, PNG, BMP or WebP picture the person may update. Both open one edit mode in the slide's place: a crop with quarter turns, labels, pen strokes, arrows, boxes and hidden areas, with undo and redo. It works under a finger and by keyboard alone. Done writes them into the picture, which keeps its type. Leaving with something drawn asks first.

A picture that waits in an upload dialog keeps its original and its shapes beside the edited file until it uploads: Draw opens them again. A stored picture gives its place to the edited one, and its shapes are part of the picture from then on. A hidden area is painted over: the saved file holds nothing of what it covered.

## Replacing a file

A stored file can give its place to another. An edit of a picture in the viewer does, and the request takes any file. The row keeps its id, name and description: every document and tile that names it shows the new file. `fileReplacedAt` and `fileReplacedBy` say when and by whom, which the viewer's info shows. A replace notifies nobody.

A device shows the new file at once, online or offline. It keeps the file as it keeps an offline upload, and the upload service sends it and asks the server to put it in place. The request names the file the device read. When someone replaced that file in the meantime the server refuses: the device gives up its version, says so and shows the stored file.

Every copy of a file on a device remembers the replace stamp of the row it was read under. Under another stamp the copy is a miss: the device drops it and downloads the file again. A copy from before a first replace carries no stamp, which reads as never replaced.

## Statuses

- Blob upload status (per local blob): `pending → uploading → uploaded | failed`, or `local-only` without cloud config; a deferred upload keeps its `cloudKeys` on the blob until the row has them (`keysLinkedAt`); `useBlobUploadStatus` feeds the thumbnail badge. Downloaded blobs are also stamped `uploaded` ("exists in cloud").
- Download-queue status (per attachment): `pending → downloading → downloaded | failed`.
- Row optimism: rows from `createOptimisticRow` carry `_optimistic`; `isPersisted()` (`types.ts`) gates cloud operations (presigned URLs, download queueing) on real rows.

## Permissions & limits

The backend enforces everything:

- **Roles**: org admins have full CRUD; members create and read, and update and delete what they created (`shared/config/permissions-config.ts`).
- **Signing** a presigned URL is permission-checked and fails closed. It refuses a key outside the organization's prefix, a bucket other than the app's own, and `blob:` keys.
- **Upload**: the upload token signs the uploader's own prefix, `<organizationId>/<userId>`, only for a member who may create attachments there. The signed upload caps its file count and total size.
- **Create** refuses a key outside that prefix and checks that every key names a stored object, whose size it keeps.
- **Offline rows**: linking keys to a row created offline (`linkAttachmentKeys`) is the uploader's alone, under their own `<organizationId>/<userId>` prefix, while the row has no stored file.
- **Replace** is an update of the row. It takes keys under the caller's own prefix and the key of the file the caller read. A link, a file still on a device and a file in the public bucket are never replaced.
- **Quota**: a create past the tenant quota (default 100 attachments) is refused with 403 `restrict_by_app`.

A presigned URL serves a raster image, audio, video or a PDF inline as the type the row declares and any other file as a download. An uploaded page never renders on the bucket's host. It works for two hours. It outlives a member's removal or the file's deletion by two hours at most.

A deleted attachment keeps its files for the deleted-items period. When the row goes, removed by the nightly retention job or with its channel or organization, the deletion queue's job deletes its files, and for an organization everything under its prefix ([Data lifecycle](../../../../cella/docs/ARCHITECTURE.md#data-lifecycle)). A file a replace took out of a row is deleted with the request, and the same job deletes what that missed. The buckets keep deleted objects recoverable until their noncurrent versions expire.

The frontend gates upload (an unconditional `can.attachment.create`, on a channel in `attachmentUploadTargets`), inline rename and description edits (`update`; without it the sheet opens read-only) and row and bulk delete (`delete`, resolved per row).

Upload limits and accepted file types: `appConfig.uploads`; local-cache behavior: `appConfig.localBlobStorage` (enabled flag, per-file/total size caps, content-type filters, concurrency, retry delays).
