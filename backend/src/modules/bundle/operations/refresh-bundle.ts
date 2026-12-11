// review status:unreviewed

import type { OrgContext } from '#/core/context';
import { tenantRead } from '#/db/tenant-transaction';
import { servedRow } from '#/db/utils/served-columns';
import { assemblyOutcome, cancelAssembly, readAssemblyStatus } from '#/lib/transloadit';
import { runAsServer } from '#/lib/write-context';
import { withActorRef } from '#/modules/actors/actor-refs';
import { bundlesTable } from '#/modules/bundle/bundle-db';
import { findBundleStorage } from '#/modules/bundle/bundle-queries';
import { getOwnBundle } from '#/modules/bundle/operations/get-bundle';
import { failIdleVolumes, settleBundleVolume, type VolumeOutcome } from '#/modules/bundle/operations/settle-bundle-volume';
import { log } from '#/utils/logger';

/** How long a volume may pack, or wait for its start in a building bundle, before it fails: a browser may have died. */
const bundleIdleMs = 60 * 60 * 1000;

/**
 * Settles each uploading volume as its callback would, running as the server: the creator who asked is notified.
 * @throws AppError 404 for a bundle that is not the caller's.
 */
export async function refreshBundleOp(ctx: OrgContext, bundleId: string) {
  const entity = await getOwnBundle(ctx, bundleId);
  const row = await tenantRead(ctx, (readCtx) => findBundleStorage(readCtx, entity));

  const ref = { tenantId: entity.tenantId, organizationId: entity.organizationId, bundleId: entity.id };
  let bundle = servedRow(bundlesTable, entity);
  for (const [index, { status }] of entity.volumes.entries()) {
    const volume = index + 1;
    const assembly = row?.assemblies[String(volume)];
    if (status !== 'uploading' || !assembly?.statusUrl) continue;

    let outcome: VolumeOutcome = { kind: 'running' };
    try {
      outcome = assemblyOutcome(await readAssemblyStatus(assembly.statusUrl));
    } catch (error) {
      log.warn('Bundle volume status unread', { bundleId, volume, error });
    }
    if (outcome.kind === 'running' && Date.now() - Date.parse(assembly.startedAt) > bundleIdleMs) {
      outcome = { kind: 'failed', failure: 'timeout' };
      await cancelAssembly(assembly.statusUrl);
    }

    const settled = await runAsServer(() => settleBundleVolume({ ...ref, volume }, outcome));
    if (settled) bundle = settled;
  }

  if (bundle.status === 'building') {
    const failed = await runAsServer(() => failIdleVolumes(ref, bundleIdleMs));
    if (failed) bundle = failed;
  }

  return withActorRef(ctx, bundle);
}
