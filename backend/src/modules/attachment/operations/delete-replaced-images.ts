// review status:unreviewed

import { appConfig } from 'shared';
import { isOrganizationKey } from 'shared/documents/media-ref';
import { baseDb } from '#/db/db';
import { tenantReadById } from '#/db/tenant-transaction';
import { deleteStoredObjects, isObjectStorageConfigured } from '#/lib/object-storage';
import { findLiveAttachmentKeys, findNamedImageKeys } from '#/modules/attachment/attachment-queries';
import { publicKeyOf } from '#/modules/attachment/helpers/storage-key';
import { log } from '#/utils/logger';

/** The `imageColumns` of db/storage-columns.ts, under their field names on a user or channel row. */
const imageFields = ['thumbnailUrl', 'bannerUrl'] as const;

type ImageValues = Partial<Record<(typeof imageFields)[number], unknown>>;

interface DeleteReplacedImagesOpts {
  /** The user or organization the images belong to; an organization's channel rows also keep its images. */
  holder: { userId: string } | { organizationId: string; tenantId: string };
  before: ImageValues;
  /** The values the write set; a column left out was not written. */
  after: ImageValues;
}

/**
 * Deletes images a committed write replaced that no row of the holder and no live attachment of the tenant names.
 * An image outside the holder's prefix is never deleted.
 */
export async function deleteReplacedImages({ holder, before, after }: DeleteReplacedImagesOpts): Promise<void> {
  if (!isObjectStorageConfigured()) return;
  const stillNamed = new Set(imageFields.map((field) => (after[field] === undefined ? before[field] : after[field])));
  // A user's uploads lie under their id the way an organization's lie under its id: one prefix rule fits both.
  const holderPrefix = 'userId' in holder ? holder.userId : holder.organizationId;
  const keys = imageFields.flatMap((field) => {
    const url = before[field];
    if (after[field] === undefined || typeof url !== 'string' || stillNamed.has(url)) return [];
    const key = publicKeyOf(url);
    return key && isOrganizationKey(key, holderPrefix) ? [key] : [];
  });
  if (keys.length === 0) return;

  try {
    const [images, attachments] = await Promise.all([
      findNamedImageKeys({ var: { db: baseDb } }, { keys, holder }),
      'tenantId' in holder
        ? tenantReadById(holder.tenantId, (db) => findLiveAttachmentKeys({ var: { db } }, { tenantId: holder.tenantId, keys }))
        : new Set<string>(),
    ]);
    const unnamed = keys.filter((key) => !images.has(key) && !attachments.has(key));
    if (unnamed.length > 0) await deleteStoredObjects(appConfig.s3.publicBucketName, unnamed);
  } catch (error) {
    log.error('Replaced images could not be deleted', { keys, err: error });
  }
}
