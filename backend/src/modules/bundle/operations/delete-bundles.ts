import { isSignableKey } from 'shared/utils/storage-key';
import type { ActorContext } from '#/core/context';
import { deleteStoredObjects, isObjectStorageConfigured } from '#/lib/object-storage';
import { cancelAssembly } from '#/lib/transloadit';
import { recordSecurityEvent } from '#/modules/activities/record-security-event';
import { type BundleModel, bundlesTable } from '#/modules/bundle/bundle-db';
import { deleteProductsOp } from '#/modules/entities/operations/delete-products';
import type { StxBase } from '#/schemas/sync-transaction-schemas';
import { log } from '#/utils/logger';

/**
 * Stops what a deleted bundle still has running and removes its zips at once, best effort: the delete has committed.
 * The tombstone's removal after the deleted-items period queues the same keys for the stored-file cleanup.
 */
async function releaseBundles(removed: BundleModel[]) {
  for (const bundle of removed) {
    const running = bundle.volumes.flatMap(({ state }, index) => {
      const assembly = bundle.assemblies[String(index + 1)];
      return state === 'uploading' && assembly?.statusUrl ? [assembly.statusUrl] : [];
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

/**
 * Soft-deletes the bundles the caller may delete, their creator's alone, as {@link deleteProductsOp} does for every
 * product, then releases them and records each delete as a security event.
 */
export async function deleteBundlesOp(ctx: ActorContext, ids: string[], stx?: Pick<StxBase, 'mutationId' | 'sourceId'>) {
  const {
    results,
    rejectedIds,
    onDeleteResult: removed = [],
  } = await deleteProductsOp(ctx, { entityType: 'bundle', table: bundlesTable, ids, stx, onDelete: async (_txCtx, deleted) => deleted });

  await releaseBundles(removed);
  for (const { id, status, tenantId, organizationId } of removed) {
    await recordSecurityEvent('bundle.deleted', {
      outcome: 'success',
      subject: { entityType: 'bundle', id },
      tenantId,
      organizationId,
      details: { status },
    });
  }
  return { results, rejectedIds };
}
