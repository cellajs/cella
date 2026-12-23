// review:unreviewed

import { appConfig } from 'shared';
import { isOrganizationKey } from 'shared/documents/media-ref';
import { baseDb } from '#/db/db';
import { imageFields } from '#/db/storage-columns';
import { tenantReadById } from '#/db/tenant-transaction';
import { deleteStoredObjects, isObjectStorageConfigured, publicKeyOf } from '#/lib/object-storage';
import { findNamedFileKeys, findNamedImageKeys } from '#/modules/entities/entities-queries';
import { log } from '#/utils/logger';

type ImageValues = Partial<Record<(typeof imageFields)[number], unknown>>;

interface DeleteReplacedImagesOpts {
  /** Owner whose rows (including child channels for orgs) are checked for remaining references. */
  holder: { userId: string } | { organizationId: string };
  before: ImageValues;
  /** Newly written image fields; omitted fields were not modified. */
  after: ImageValues;
}

/**
 * Deletes S3 images replaced by a committed write if no remaining row or attachment references them.
 * Ignores URLs outside the holder's storage prefix.
 */
export async function deleteReplacedImages({ holder, before, after }: DeleteReplacedImagesOpts): Promise<void> {
  if (!isObjectStorageConfigured()) return;
  const stillNamed = new Set(imageFields.map((field) => (after[field] === undefined ? before[field] : after[field])));
  // Both user and organization uploads share the `{holderId}/` prefix rule.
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
      'organizationId' in holder
        ? tenantReadById(holder.organizationId, (db) => findNamedFileKeys({ var: { db } }, { organizationId: holder.organizationId, keys }))
        : new Set<string>(),
    ]);
    const unnamed = keys.filter((key) => !images.has(key) && !attachments.has(key));
    if (unnamed.length > 0) await deleteStoredObjects(appConfig.s3.publicBucketName, unnamed);
  } catch (error) {
    log.error('Replaced images could not be deleted', { keys, err: error });
  }
}
