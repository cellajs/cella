// review:unreviewed

import type { OrgContext } from '#/core/context';
import { tenantRead } from '#/db/tenant-transaction';
import { servedRow } from '#/db/utils/served-columns';
import { cancelAssembly, fetchAssemblyStatus } from '#/lib/transloadit';
import { runAsServer } from '#/lib/write-provenance';
import { withActorRef } from '#/modules/actors/actor-refs';
import { bundlesTable } from '#/modules/bundle/bundle-db';
import { findBundleStorage } from '#/modules/bundle/bundle-queries';
import type { BundleResponse } from '#/modules/bundle/bundle-schema';
import { assemblyOutcome } from '#/modules/bundle/helpers/bundle-assembly';
import { failIdleVolumes, hasIdleVolumes, settleBundleVolume, type VolumeOutcome } from '#/modules/bundle/operations/settle-bundle-volume';
import { getValidProduct } from '#/permissions/get-valid-product';
import { log } from '#/utils/logger';

/** How long a volume may pack, or wait for its start in a building bundle, before it fails: a browser may have died. */
const bundleIdleMs = 60 * 60 * 1000;

/**
 * Settles each uploading volume as its callback would, running as the server: the creator who asked is notified.
 * @throws AppError 404 for a bundle the caller may not read.
 */
export async function refreshBundleOp(ctx: OrgContext, bundleId: string): Promise<BundleResponse> {
  const { entity, row } = await tenantRead(ctx, async (readCtx) => {
    const { entity } = await getValidProduct(readCtx, bundleId, 'bundle', 'read');
    return { entity, row: await findBundleStorage(readCtx, entity) };
  });

  const ref = { organizationId: entity.organizationId, bundleId: entity.id };
  const uploading = entity.volumes.flatMap(({ status, startedAt }, index) => {
    const assembly = row?.assemblies[String(index + 1)];
    return status === 'uploading' && assembly && startedAt ? [{ volume: index + 1, assembly, startedAt }] : [];
  });
  const outcomes = await Promise.all(
    uploading.map(async ({ volume, assembly, startedAt }) => {
      let outcome: VolumeOutcome = { kind: 'running' };
      try {
        outcome = assemblyOutcome(await fetchAssemblyStatus(assembly.statusUrl));
      } catch (error) {
        log.warn('Bundle volume status unread', { bundleId, volume, error });
      }
      if (outcome.kind === 'running' && Date.now() - Date.parse(startedAt) > bundleIdleMs) {
        outcome = { kind: 'failed', failure: 'timeout' };
        await cancelAssembly(assembly.statusUrl);
      }
      return { volume, outcome };
    }),
  );

  let bundle = servedRow(bundlesTable, entity);
  for (const { volume, outcome } of outcomes) {
    const storage = { bucketName: entity.bucketName, key: entity.keys[String(volume)] };
    bundle = (await runAsServer(() => settleBundleVolume({ ...ref, volume }, outcome, storage))) ?? bundle;
  }

  if (hasIdleVolumes(bundle, bundleIdleMs)) {
    bundle = (await runAsServer(() => failIdleVolumes(ref, bundleIdleMs))) ?? bundle;
  }

  return withActorRef(ctx, bundle);
}
