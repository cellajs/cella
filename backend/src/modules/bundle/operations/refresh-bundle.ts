import { and, eq } from 'drizzle-orm';
import type { OrgContext } from '#/core/context';
import { tenantRead } from '#/db/tenant-context';
import { assemblyOutcome, cancelAssembly, readAssemblyStatus } from '#/lib/transloadit';
import { runAsServer } from '#/lib/write-context';
import { withActorRef } from '#/modules/actors/actor-refs';
import { bundlesTable } from '#/modules/bundle/bundle-db';
import { withoutAssemblies } from '#/modules/bundle/bundle-queries';
import { failIdleVolumes, settleBundleVolume, type VolumeOutcome } from '#/modules/bundle/operations/settle-bundle-volume';
import { getValidProduct } from '#/permissions/get-valid-product';
import { log } from '#/utils/logger';

/**
 * How long a volume may pack, and a building bundle may wait for its next volume to start, before it fails: a browser
 * that died mid-upload leaves its Assembly waiting for hours, and one that died between two starts leaves no job at all.
 */
const bundleIdleMs = 60 * 60 * 1000;

/**
 * Asks Transloadit how each volume still uploading stands and settles it as its notification would: for a notification
 * that never came, as on a development machine Transloadit cannot reach. A volume that started over an hour ago and is
 * not done fails with `timeout`, and its Assembly is cancelled; so do the volumes that never started of a building bundle
 * nothing changed for an hour. The settle runs as the server: the creator who asked is told when it ends.
 * @returns The bundle as it is now.
 * @throws AppError 404 for a bundle that is not the caller's.
 */
export async function refreshBundleOp(ctx: OrgContext, bundleId: string) {
  const { entity } = await getValidProduct(ctx, bundleId, 'bundle', 'read');
  const [row] = await tenantRead(ctx, (readCtx) =>
    readCtx.var.db
      .select({ assemblies: bundlesTable.assemblies })
      .from(bundlesTable)
      .where(and(eq(bundlesTable.id, entity.id), eq(bundlesTable.organizationId, entity.organizationId))),
  );

  const ref = { tenantId: entity.tenantId, organizationId: entity.organizationId, bundleId: entity.id };
  let bundle = withoutAssemblies(entity);
  for (const [index, { state }] of entity.volumes.entries()) {
    const volume = index + 1;
    const assembly = row?.assemblies[String(volume)];
    if (state !== 'uploading' || !assembly?.statusUrl) continue;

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
