// review status:unreviewed

import { asc, gt, inArray } from 'drizzle-orm';
import { appConfig, isProduct, type ProductEntityType } from 'shared';
import { isOrganizationKey } from 'shared/documents/media-ref';
import { isLocalStorageKey, isSignableKey } from 'shared/storage-key';
import { baseDb } from '#/db/db';
import { imageColumns } from '#/db/storage-columns';
import { tenantWriteById } from '#/db/tenant-transaction';
import { deleteStoredObjects, deleteStoredPrefix, isObjectStorageConfigured } from '#/lib/object-storage';
import { findLiveAttachmentKeys, findNamedImageKeys } from '#/modules/attachment/attachment-queries';
import { publicKeyOf } from '#/modules/attachment/helpers/storage-key';
import { type DeletedStorageModel, deletedStorageTable } from '#/modules/entities/deleted-storage-db';
import { retireYjsDocuments } from '#/modules/yjs/operations/retire-yjs-documents';
import { getYjsMaterializer } from '#/modules/yjs/yjs-materializers';
import { log } from '#/utils/logger';

const batchSize = 500;

/** No batch starts after this: the job expires at 15 minutes. */
const runBudgetMs = 8 * 60 * 1000;

interface StoredObject {
  bucketName: string;
  key: string;
}

/** Objects a deleted row named under its organization's or user's prefix; a seeded or shared object stays. */
function storedObjectsOf({ entityType, entityId, organizationId, storage }: DeletedStorageModel): StoredObject[] {
  const objects: StoredObject[] = [];
  const { bucket_name: bucketName, keys } = storage;
  if (typeof bucketName === 'string' && organizationId && keys && typeof keys === 'object') {
    for (const key of Object.values(keys)) {
      if (typeof key === 'string' && !isLocalStorageKey(key) && isSignableKey(key, bucketName, organizationId)) objects.push({ bucketName, key });
    }
  }
  const prefixId = entityType === 'user' ? entityId : organizationId;
  for (const column of imageColumns) {
    const url = storage[column];
    const key = typeof url === 'string' ? publicKeyOf(url) : null;
    // `isOrganizationKey` is the prefix rule of every upload path, a user's personal prefix included.
    if (key && prefixId && isOrganizationKey(key, prefixId)) objects.push({ bucketName: appConfig.s3.publicBucketName, key });
  }
  return objects;
}

/** Retires documents, then deletes files no live attachment or remaining image names; a user's rows have no tenant. */
async function clearTenant(tenantId: string | null, rows: DeletedStorageModel[]): Promise<void> {
  const objects = rows.flatMap(storedObjectsOf);
  let released = objects;
  const documents = new Map<ProductEntityType, string[]>();
  for (const row of rows) {
    if (isProduct(row.entityType) && getYjsMaterializer(row.entityType))
      documents.set(row.entityType, [...(documents.get(row.entityType) ?? []), row.entityId]);
  }

  if (tenantId && (objects.length > 0 || documents.size > 0)) {
    released = await tenantWriteById(tenantId, async (db) => {
      for (const [entityType, entityIds] of documents) await retireYjsDocuments({ var: { db } }, { entityType, entityIds });
      const named = await findLiveAttachmentKeys({ var: { db } }, { tenantId, keys: objects.map(({ key }) => key) });
      // Another organization's images keep no key under this organization's prefix.
      for (const [organizationId, held] of Map.groupBy(rows, (row) => row.organizationId)) {
        if (!organizationId) continue;
        const keys = held.flatMap(storedObjectsOf).map(({ key }) => key);
        for (const key of await findNamedImageKeys({ var: { db } }, { keys, holder: { organizationId } })) named.add(key);
      }
      return objects.filter(({ key }) => !named.has(key));
    });
  }

  if (!isObjectStorageConfigured()) return;
  for (const bucketName of new Set(released.map((object) => object.bucketName))) {
    const keys = released.filter((object) => object.bucketName === bucketName).map(({ key }) => key);
    await deleteStoredObjects(bucketName, keys);
  }
  for (const { entityType, entityId } of rows) {
    if (entityType !== 'organization') continue;
    // A stored key may keep the leading slash of the signed upload path, which `isOrganizationKey` tolerates too.
    for (const prefix of [`${entityId}/`, `/${entityId}/`]) {
      for (const bucketName of [appConfig.s3.privateBucketName, appConfig.s3.publicBucketName]) await deleteStoredPrefix(bucketName, prefix);
    }
  }
}

/**
 * Clears what deleted entity rows left outside their tables, from the queue their delete triggers fill.
 * @returns The number of queue rows cleared.
 * @throws After the last batch, when any tenant failed: the jobs service records a failed run.
 */
export async function clearDeletedStorage(): Promise<number> {
  const deadline = Date.now() + runBudgetMs;
  let cleared = 0;
  // The next batch starts after the last row this run read: a failed tenant's rows stay in the queue.
  let afterId = 0;
  const failed = new Set<string | null>();

  while (Date.now() < deadline) {
    const rows = await baseDb
      .select()
      .from(deletedStorageTable)
      .where(gt(deletedStorageTable.id, afterId))
      .orderBy(asc(deletedStorageTable.id))
      .limit(batchSize);
    if (rows.length === 0) break;
    afterId = rows[rows.length - 1].id;

    for (const [tenantId, tenantRows] of Map.groupBy(rows, (row) => row.tenantId)) {
      try {
        await clearTenant(tenantId, tenantRows);
        const ids = tenantRows.map(({ id }) => id);
        await baseDb.delete(deletedStorageTable).where(inArray(deletedStorageTable.id, ids));
        cleared += tenantRows.length;
      } catch (error) {
        failed.add(tenantId);
        log.error('Clearing deleted storage failed for a tenant', { tenantId, error });
      }
    }
    if (rows.length < batchSize) break;
  }

  if (cleared > 0) log.info('Deleted storage cleared', { rows: cleared });
  if (failed.size > 0) throw new Error(`Clearing deleted storage failed for ${failed.size} tenant(s)`);
  return cleared;
}
