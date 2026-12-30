// review:unreviewed

import type { Dexie } from 'dexie';
import type { Attachment } from 'sdk';
import type { UploadTemplateId } from 'shared';
import { getLocalUserDb } from '~/query/local-user-db';

export type UploadStatus = 'pending' | 'uploading' | 'uploaded' | 'failed' | 'local-only';
export type DownloadStatus = 'pending' | 'downloading' | 'downloaded' | 'failed';

/** Transloadit blob stages: raw upload, processed original, conversion, mid-size preview, tiny grid-cell thumbnail. */
export type BlobVariant = 'raw' | Exclude<keyof Attachment['keys'], 'waveform'>;

export const makeBlobKey = (attachmentId: string, variant: BlobVariant): string => `${attachmentId}:${variant}`;

/** Kept with a blob for a re-upload: `templateId` decides the bucket. */
export interface UploadContext {
  templateId: UploadTemplateId;
}

/** One table holds local uploads and blobs fetched for offline viewing. */
export interface AttachmentBlob {
  /** `${attachmentId}:${variant}`, from `makeBlobKey`. */
  id: string;

  attachmentId: string;
  variant: BlobVariant;
  organizationId: string;
  blob: Blob;

  filename?: string;

  uploadContext?: UploadContext;

  /** In bytes, denormalized for filtering. */
  size: number;

  /** MIME type (denormalized for filtering) */
  contentType: string;

  source: 'upload' | 'download';

  /** `uploaded` means the file is in the cloud, downloads included; `local-only` means no cloud is configured. */
  uploadStatus: UploadStatus;

  /** Set once the upload service took the blob, whose row exists: cut off by a close, it is sent again. A dialog's own upload has no row yet. */
  claimed?: boolean;

  /** Only when `source` is `upload`. */
  uploadAttempts?: number;

  /** Next retry under exponential backoff, only when `source` is `upload`. */
  nextRetryAt?: Date;

  /** Only when `source` is `upload`, and only while the last attempt failed. */
  lastError?: string;

  /** Keys of a deferred upload, kept until the attachment row has them. */
  cloudKeys?: Attachment['keys'];
  cloudConvertedContentType?: string | null;
  /** Set once the attachment row holds `cloudKeys`; the upload service retries the link while unset. */
  keysLinkedAt?: Date;
  linkAttempts?: number;

  storedAt: Date;

  /** In ms, set on downloaded blobs: the offline budget keeps the newest and ranks uploads by `storedAt`. */
  attachmentCreatedAt?: number;

  /** The row's `fileReplacedAt` this blob was stored for; null for the file as uploaded. */
  fileReplacedAt: string | null;

  /** Set while the blob waits to replace the attachment's stored file: the row's `keys.original` it was made from. */
  replacesKey?: string;
}

export interface DownloadQueueEntry {
  /** Matches Attachment.id */
  id: string;

  organizationId: string;

  /** Lower runs first: the attachment's `createdAt` in ms, negated. */
  priority: number;

  status: DownloadStatus;
  queuedAt: Date;
  attempts: number;

  /** The row's `fileReplacedAt` this entry was queued for; a row with another one is queued again. */
  fileReplacedAt: string | null;
}

/** The accessors throw while signed out: check `getLocalUserDb()` first. */
export const attachmentsDb = {
  get blobs(): Dexie.Table<AttachmentBlob, string> {
    return boundDb().blobs;
  },
  get downloadQueue(): Dexie.Table<DownloadQueueEntry, string> {
    return boundDb().downloadQueue;
  },
};

function boundDb() {
  const db = getLocalUserDb();
  if (!db) throw new Error('[attachmentsDb] No localUserDb bound (signed out)');
  return db;
}
