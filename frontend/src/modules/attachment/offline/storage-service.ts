// review:unreviewed

import type { Attachment } from 'sdk';
import { appConfig } from 'shared';
import {
  type AttachmentBlob,
  attachmentsDb,
  type BlobVariant,
  makeBlobKey,
  type UploadContext,
  type UploadStatus,
} from '~/modules/attachment/offline/attachments-db';
import { downloadQueue } from '~/modules/attachment/offline/download-queue';
import { groupBy } from '~/modules/attachment/offline/group-by';
import { isUploadCandidate } from '~/modules/attachment/offline/is-upload-candidate';
import type { OfflineFilesRules } from '~/modules/attachment/offline/offline-files-store';
import type { CustomUppyFile } from '~/modules/common/uploader/types';
import { findInCache } from '~/query/lists/find-in-list-cache';
import { getLocalUserDb, type LocalUserDatabase } from '~/query/local-user-db';

/** The replace stamp of the attachment's row in this browser tab's cache; undefined for a row it does not hold. */
const cachedFileStamp = (attachmentId: string) => findInCache<Attachment>('attachment', attachmentId)?.fileReplacedAt;

/** A download, or an upload whose file and keys already reached the cloud. */
const isEvictable = (blob: AttachmentBlob) =>
  blob.source === 'download' || (blob.uploadStatus === 'uploaded' && (!blob.cloudKeys || !!blob.keysLinkedAt));

/** The attachments whose file no server holds, or whose row does not name it yet. */
export async function countUnsentFiles(db: LocalUserDatabase): Promise<number> {
  const unsent = await db.blobs.filter((blob) => !isEvictable(blob)).toArray();
  return new Set(unsent.map(({ attachmentId }) => attachmentId)).size;
}

const fileVariants = new Set<BlobVariant>(['raw', 'original', 'converted']);

/** Age rank of a blob's attachment, larger is newer. */
const rankOf = (blob: AttachmentBlob) => blob.attachmentCreatedAt ?? blob.storedAt.getTime();

const sumBytes = (blobs: AttachmentBlob[]) => blobs.reduce((total, blob) => total + blob.size, 0);

// `original` never falls back to a display variant: a download or "Put in" would hand out other bytes under its name.
const fallbackChains: Record<BlobVariant, readonly BlobVariant[]> = {
  thumbnail: ['thumbnail', 'preview', 'original', 'raw'],
  preview: ['preview', 'original', 'raw'],
  converted: ['converted', 'original', 'raw'],
  original: ['original', 'raw'],
  raw: ['raw'],
};

class AttachmentStorageService {
  /** Revoked by this service when the attachment's blobs change. */
  private readonly sharedBlobUrls = new Map<string, string>();

  private async getBlobWithVariant(
    attachmentId: string,
    variant: BlobVariant,
    fallsBack = false,
  ): Promise<{ blob: AttachmentBlob; actualVariant: BlobVariant } | null> {
    const chain = fallsBack ? fallbackChains[variant] : [variant];

    for (const candidate of chain) {
      const blob = await this.getBlob(makeBlobKey(attachmentId, candidate));
      if (blob && holdsNamedFile(blob)) return { blob, actualVariant: candidate };
    }
    return null;
  }

  async createBlobUrlWithVariant(
    attachmentId: string,
    variant: BlobVariant,
    fallsBack = true,
  ): Promise<{ url: string; actualVariant: BlobVariant; contentType: string } | null> {
    const result = await this.getBlobWithVariant(attachmentId, variant, fallsBack);
    if (!result) return null;

    const url = URL.createObjectURL(result.blob.blob);
    return { url, actualVariant: result.actualVariant, contentType: result.blob.contentType };
  }

  /** One stored variant of the row's file with its type; null when this device keeps none. */
  async getVariantBlob(attachmentId: string, variant: BlobVariant): Promise<Pick<AttachmentBlob, 'blob' | 'contentType'> | null> {
    return (await this.getBlobWithVariant(attachmentId, variant))?.blob ?? null;
  }

  /** Stable until the attachment's blobs change or its file is replaced; the caller never revokes it. */
  async getSharedBlobUrl(attachmentId: string, variant: BlobVariant, fallsBack = true): Promise<string | null> {
    // The stamp is part of the key: another browser tab may have stored the blobs of a replaced file.
    const key = `${attachmentId}::${variant}::${fallsBack ? 'fb' : 'nf'}::${cachedFileStamp(attachmentId) ?? ''}`;
    const cached = this.sharedBlobUrls.get(key);
    if (cached) return cached;

    const result = await this.getBlobWithVariant(attachmentId, variant, fallsBack);
    if (!result) return null;

    // A concurrent resolve may have populated the cache while this call awaited the blob lookup.
    const raced = this.sharedBlobUrls.get(key);
    if (raced) return raced;

    const url = URL.createObjectURL(result.blob.blob);
    this.sharedBlobUrls.set(key, url);
    return url;
  }

  /** The attachment id behind a shared blob URL, or undefined when this service did not make the URL. */
  attachmentOfSharedBlobUrl(url: string): string | undefined {
    for (const [key, shared] of this.sharedBlobUrls) if (shared === url) return key.slice(0, key.indexOf('::'));
    return undefined;
  }

  /** Call whenever the attachment's blobs change. */
  private invalidateSharedBlobUrls(attachmentId: string): void {
    const prefix = `${attachmentId}::`;
    for (const [key, url] of this.sharedBlobUrls) {
      if (!key.startsWith(prefix)) continue;
      URL.revokeObjectURL(url);
      this.sharedBlobUrls.delete(key);
    }
  }

  /** Stores a variant fetched for the row as `attachment` holds it: a replace since then leaves the blob behind. */
  async storeDownloadBlobWithVariant(
    { id: attachmentId, organizationId, createdAt, fileReplacedAt }: Pick<Attachment, 'id' | 'organizationId' | 'createdAt' | 'fileReplacedAt'>,
    variant: BlobVariant,
    blob: Blob,
    contentType: string,
  ): Promise<AttachmentBlob> {
    const key = makeBlobKey(attachmentId, variant);

    const record: AttachmentBlob = {
      id: key,
      attachmentId,
      variant,
      organizationId,
      blob,
      size: blob.size,
      contentType,
      source: 'download',
      uploadStatus: 'uploaded',
      storedAt: new Date(),
      attachmentCreatedAt: Date.parse(createdAt),
      fileReplacedAt,
    };

    try {
      await attachmentsDb.blobs.put(record);
      // Drop stale shared URLs so the next resolve picks up this variant.
      this.invalidateSharedBlobUrls(attachmentId);
      return record;
    } catch (error) {
      console.error('[AttachmentStorage] Failed to store download blob:', error);
      throw error;
    }
  }

  async evictRawBlob(attachmentId: string): Promise<boolean> {
    const rawKey = makeBlobKey(attachmentId, 'raw');
    try {
      // Never evict raw without a durable variant stored: a resource with no cloud key would become unresolvable.
      const hasDurable = (await this.hasVariant(attachmentId, 'original')) || (await this.hasVariant(attachmentId, 'converted'));
      if (!hasDurable) {
        console.debug(`[AttachmentStorage] Skipped raw eviction for ${attachmentId}: no durable variant stored`);
        return false;
      }

      const rawBlob = await attachmentsDb.blobs.get(rawKey);
      if (!rawBlob) return false;
      await attachmentsDb.blobs.delete(rawKey);
      // A shared URL may have fallen back to the removed raw blob.
      this.invalidateSharedBlobUrls(attachmentId);
      console.debug(`[AttachmentStorage] Evicted raw blob for ${attachmentId}`);
      return true;
    } catch (error) {
      console.error(`[AttachmentStorage] Failed to evict raw blob (${attachmentId}):`, error);
      return false;
    }
  }

  async hasVariant(attachmentId: string, variant: BlobVariant): Promise<boolean> {
    try {
      const blob = await attachmentsDb.blobs.get(makeBlobKey(attachmentId, variant));
      return !!blob && holdsNamedFile(blob);
    } catch {
      return false;
    }
  }

  /** Deletes the blobs of a file the row no longer identifies; a file that waits to replace it stays. */
  async dropReplacedBlobs({ id, fileReplacedAt }: Pick<Attachment, 'id' | 'fileReplacedAt'>): Promise<void> {
    const dropped = await attachmentsDb.blobs
      .where('attachmentId')
      .equals(id)
      .filter((blob) => blob.replacesKey === undefined && blob.fileReplacedAt !== fileReplacedAt)
      .delete();
    if (dropped > 0) this.invalidateSharedBlobUrls(id);
  }

  /**
   * Keeps `file` as the attachment's file until the upload service stores it in the stored file's place.
   * The attachment's other blobs go: they hold the file it replaces.
   */
  async storeReplacement(attachment: Attachment, file: File, replacesKey: string): Promise<void> {
    const key = makeBlobKey(attachment.id, 'raw');
    const waiting = await attachmentsDb.blobs.get(key);
    await attachmentsDb.blobs.where('attachmentId').equals(attachment.id).delete();
    await attachmentsDb.blobs.put({
      id: key,
      attachmentId: attachment.id,
      variant: 'raw',
      organizationId: attachment.organizationId,
      blob: file,
      filename: file.name,
      uploadContext: { templateId: 'attachment' },
      size: file.size,
      contentType: file.type,
      source: 'upload',
      uploadStatus: 'pending',
      uploadAttempts: 0,
      storedAt: new Date(),
      fileReplacedAt: attachment.fileReplacedAt,
      // A second edit before the first was stored still replaces the file the server holds.
      replacesKey: waiting?.replacesKey ?? replacesKey,
    });
    this.invalidateSharedBlobUrls(attachment.id);
  }

  async hasWaitingReplacement(attachmentId: string): Promise<boolean> {
    return (await this.getBlob(makeBlobKey(attachmentId, 'raw')))?.replacesKey !== undefined;
  }

  /** Whether the device still holds the file `blob` was read as: a replacement stored since waits under the same blob key. */
  async holdsFile({ id, storedAt }: Pick<AttachmentBlob, 'id' | 'storedAt'>): Promise<boolean> {
    return (await this.getBlob(id))?.storedAt.getTime() === storedAt.getTime();
  }

  /** The row holds the replacement `blob` was read as: the blob is the row's file, and a file stored since replaces that one. */
  async recordReplaced(
    { id, storedAt }: Pick<AttachmentBlob, 'id' | 'storedAt'>,
    { keys, fileReplacedAt }: Pick<Attachment, 'keys' | 'fileReplacedAt'>,
  ): Promise<void> {
    await attachmentsDb.blobs
      .where('id')
      .equals(id)
      .modify((stored) => {
        if (stored.storedAt.getTime() !== storedAt.getTime()) {
          stored.replacesKey = keys.original;
          return;
        }
        Object.assign(stored, { keysLinkedAt: new Date(), fileReplacedAt });
        delete stored.lastError;
        delete stored.replacesKey;
      });
  }

  /** Drops a replacement the server rejected: the stored file shows again. */
  async dropReplacement(attachmentId: string): Promise<void> {
    await attachmentsDb.blobs.delete(makeBlobKey(attachmentId, 'raw'));
    this.invalidateSharedBlobUrls(attachmentId);
  }

  async storeUploadBlob(
    file: CustomUppyFile,
    attachmentId: string,
    organizationId: string,
    uploadStatus: UploadStatus = 'pending',
    uploadContext?: UploadContext,
  ): Promise<AttachmentBlob> {
    if (!file.data || !(file.data instanceof Blob)) throw new Error('File data must be a Blob');

    const blob = file.data;
    const size = file.size ?? blob.size;

    const key = makeBlobKey(attachmentId, 'raw');

    const record: AttachmentBlob = {
      id: key,
      attachmentId,
      variant: 'raw',
      organizationId,
      blob,
      filename: file.name || undefined,
      uploadContext,
      size,
      contentType: file.type || 'application/octet-stream',
      source: 'upload',
      uploadStatus,
      uploadAttempts: 0,
      storedAt: new Date(),
      fileReplacedAt: null,
    };

    try {
      await attachmentsDb.blobs.add(record);
      this.invalidateSharedBlobUrls(attachmentId);
      return record;
    } catch (error) {
      console.error('[AttachmentStorage] Failed to store upload blob:', error);
      throw error;
    }
  }

  private async getBlob(blobKey: string): Promise<AttachmentBlob | undefined> {
    try {
      return await attachmentsDb.blobs.get(blobKey);
    } catch (error) {
      console.error(`[AttachmentStorage] Failed to get blob (${blobKey}):`, error);
      return undefined;
    }
  }

  async deleteBlobs(attachmentIds: string[]): Promise<void> {
    try {
      for (const attachmentId of attachmentIds) {
        await attachmentsDb.blobs.where('attachmentId').equals(attachmentId).delete();
        this.invalidateSharedBlobUrls(attachmentId);
      }
    } catch (error) {
      console.error('[AttachmentStorage] Failed to delete blobs:', error);
      throw error;
    }
  }

  async updateUploadStatus(blobKey: string, status: UploadStatus, error?: string): Promise<void> {
    try {
      const updates: Partial<AttachmentBlob> = { uploadStatus: status };

      if (status === 'failed') {
        const blob = await attachmentsDb.blobs.get(blobKey);
        if (blob) {
          const attempts = blob.uploadAttempts ?? 0;
          updates.uploadAttempts = attempts + 1;
          updates.lastError = error ?? blob.lastError ?? 'Upload failed';

          const delays = appConfig.localBlobStorage.uploadRetryDelays;
          const delay = delays[Math.min(attempts, delays.length - 1)];
          updates.nextRetryAt = new Date(Date.now() + delay);
        }
      }

      if (status === 'uploaded') {
        // Dexie deletes a property updated to undefined
        updates.lastError = undefined;
        updates.nextRetryAt = undefined;
      }

      await attachmentsDb.blobs.update(blobKey, updates);
    } catch (error) {
      console.error(`[AttachmentStorage] Failed to update upload status (${blobKey}):`, error);
      throw error;
    }
  }

  /** Claims an upload candidate atomically: false when another upload, in any tab, holds the blob, or a replacement took its place. */
  async claimUpload({ id, storedAt }: Pick<AttachmentBlob, 'id' | 'storedAt'>, retryLimit: number): Promise<boolean> {
    const claimed = await attachmentsDb.blobs
      .where('id')
      .equals(id)
      .filter((blob) => blob.storedAt.getTime() === storedAt.getTime() && isUploadCandidate(blob, retryLimit))
      .modify({ uploadStatus: 'uploading', claimed: true });
    return claimed > 0;
  }

  /** The files the upload service of any page claimed and has not finished. */
  async getClaimedUploads(): Promise<AttachmentBlob[]> {
    return attachmentsDb.blobs
      .where('uploadStatus')
      .equals('uploading')
      .filter((blob) => !!blob.claimed)
      .toArray();
  }

  /** A claimed file waits for an upload again, at no attempt; one that finished meanwhile stays as it is. */
  async releaseClaim(blobKey: string): Promise<void> {
    await attachmentsDb.blobs
      .where('id')
      .equals(blobKey)
      .filter((blob) => blob.uploadStatus === 'uploading')
      .modify({ uploadStatus: 'pending' });
  }

  async recordUploaded(blobKey: string): Promise<void> {
    await this.updateUploadStatus(blobKey, 'uploaded');
  }

  async recordUploadFailure(blobKey: string, error: string): Promise<void> {
    await this.updateUploadStatus(blobKey, 'failed', error);
  }

  async recordUploadedWithKeys(blobKey: string, cloudKeys: Attachment['keys'], cloudConvertedContentType: string | null): Promise<void> {
    await attachmentsDb.blobs.update(blobKey, { cloudKeys, cloudConvertedContentType, keysLinkedAt: undefined, linkAttempts: 0 });
    await this.recordUploaded(blobKey);
  }

  async getUnlinkedUploads(maxAttempts: number): Promise<AttachmentBlob[]> {
    return attachmentsDb.blobs
      .where('uploadStatus')
      .equals('uploaded')
      .filter((blob) => !!blob.cloudKeys && !blob.keysLinkedAt && (blob.linkAttempts ?? 0) < maxAttempts)
      .toArray();
  }

  async recordKeysLinked(blobKey: string): Promise<void> {
    await attachmentsDb.blobs.update(blobKey, { keysLinkedAt: new Date(), lastError: undefined });
  }

  async recordLinkFailure(blobKey: string, error: string, attempts: number): Promise<void> {
    await attachmentsDb.blobs.update(blobKey, { linkAttempts: attempts, lastError: error });
  }

  async offlineUsage(): Promise<{ bytes: number; oldestRank: number }> {
    const blobs = (await attachmentsDb.blobs.toArray()).filter(isEvictable);
    return {
      bytes: sumBytes(blobs),
      oldestRank: blobs.reduce((oldest, blob) => Math.min(oldest, rankOf(blob)), Number.POSITIVE_INFINITY),
    };
  }

  /** `droppedBytes[i]` is what `trimToTier(tiers[i])` would delete; `lastStoredAt` (ms) is null with no evictable blob. */
  async tierFootprint(tiers: OfflineFilesRules[]): Promise<{ bytes: number; droppedBytes: number[]; lastStoredAt: number | null }> {
    const blobs = (await attachmentsDb.blobs.toArray()).filter(isEvictable);
    return {
      bytes: sumBytes(blobs),
      droppedBytes: tiers.map((rules) => sumBytes(blobsOverTier(blobs, rules))),
      lastStoredAt: blobs.length ? blobs.reduce((latest, blob) => Math.max(latest, blob.storedAt.getTime()), 0) : null,
    };
  }

  async trimToTier(rules: OfflineFilesRules): Promise<void> {
    const dropped = blobsOverTier((await attachmentsDb.blobs.toArray()).filter(isEvictable), rules);
    if (dropped.length === 0) return;

    await attachmentsDb.blobs.bulkDelete(dropped.map((blob) => blob.id));
    for (const attachmentId of new Set(dropped.map((blob) => blob.attachmentId))) this.invalidateSharedBlobUrls(attachmentId);
    console.debug(`[AttachmentStorage] Trimmed ${dropped.length} blobs to the offline tier`);
  }
}

/** Whether a blob holds the file its attachment's row identifies: a replace moves the row's stamp, and a file that waits to replace it is the newest. */
function holdsNamedFile(blob: AttachmentBlob): boolean {
  if (blob.replacesKey !== undefined) return true;
  const stamp = cachedFileStamp(blob.attachmentId);
  return stamp === undefined || blob.fileReplacedAt === stamp;
}

/** Returns the blobs of variants the tier drops, then the oldest attachments' blobs until the rest fits the budget. */
function blobsOverTier(blobs: AttachmentBlob[], { previews, files, budgetBytes }: OfflineFilesRules): AttachmentBlob[] {
  const keepsVariant = (blob: AttachmentBlob) => (fileVariants.has(blob.variant) ? files : previews);
  const dropped = blobs.filter((blob) => !keepsVariant(blob));

  const newestFirst = [...groupBy(blobs.filter(keepsVariant), (blob) => blob.attachmentId).values()].sort((a, b) => rankOf(b[0]) - rankOf(a[0]));
  let keptBytes = 0;
  let full = false;
  for (const attachmentBlobs of newestFirst) {
    const bytes = sumBytes(attachmentBlobs);
    // Past the first attachment that does not fit, every older one goes too: the budget keeps the newest.
    full ||= keptBytes + bytes > budgetBytes;
    if (full) dropped.push(...attachmentBlobs);
    else keptBytes += bytes;
  }
  return dropped;
}

export const attachmentStorage = new AttachmentStorageService();

/** Deletes the stored blobs and queued downloads of gone attachments: none is uploaded, linked or downloaded again. */
export function deleteStoredFiles(attachmentIds: string[]): void {
  if (!attachmentIds.length || !getLocalUserDb()) return;
  attachmentStorage.deleteBlobs(attachmentIds).catch((error) => console.error('[AttachmentStorage] Failed to delete local blobs:', error));
  // The queue logs its own failure and never rejects
  void downloadQueue.remove(attachmentIds);
}
