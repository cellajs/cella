// review status:unreviewed

import { isSignableKey } from 'shared/storage-key';
import type { ActorContext } from '#/core/context';
import { deleteStoredObjects, isObjectStorageConfigured } from '#/lib/object-storage';
import { cancelAssembly } from '#/lib/transloadit';
import { recordSecurityEvent } from '#/modules/activities/record-security-event';
import { type BundleModel, bundlesTable } from '#/modules/bundle/bundle-db';
import { deleteProductsOp } from '#/modules/entities/operations/delete-products';
import type { StxBase } from '#/schemas/sync-transaction-schemas';
import { log } from '#/utils/logger';

/** Cancels a deleted bundle's uploading volumes and removes its zips, best effort: the delete has committed. */
async function clearBundleStorage(removed: BundleModel[]) {
  for (const bundle of removed) {
    const running = bundle.volumes.flatMap(({ status }, index) => {
      const assembly = bundle.assemblies[String(index + 1)];
      return status === 'uploading' && assembly?.statusUrl ? [assembly.statusUrl] : [];
    });
    await Promise.all(running.map(cancelAssembly));

    const keys = Object.values(bundle.keys).filter((key) => isSignableKey(key, bundle.bucketName, bundle.organizationId));
    if (!keys.length || !isObjectStorageConfigured()) continue;
    try {
      await deleteStoredObjects(bundle.bucketName, keys);
    } catch (error) {
      log.warn('Bundle zips not deleted; the stored-file cleanup takes them when the tombstone goes', { bundleId: bundle.id, error });
    }
  }
}

/** Soft-deletes the bundles the caller may delete, which only their creator may, then clears their storage. */
export async function deleteBundlesOp(ctx: ActorContext, ids: string[], stx?: Pick<StxBase, 'mutationId' | 'sourceId'>) {
  const {
    results,
    refusedIds,
    onDeleteResult: removed = [],
  } = await deleteProductsOp(ctx, { entityType: 'bundle', table: bundlesTable, ids, stx, onDelete: async (_txCtx, deleted) => deleted });

  await clearBundleStorage(removed);
  for (const { id, status, tenantId, organizationId } of removed) {
    await recordSecurityEvent('bundle.deleted', {
      outcome: 'success',
      subject: { entityType: 'bundle', id },
      tenantId,
      organizationId,
      details: { status },
    });
  }
  return { results, refusedIds };
}
