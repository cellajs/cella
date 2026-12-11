// review status:unreviewed

import type { z } from '@hono/zod-openapi';
import { appConfig } from 'shared';
import type { DbContext } from '#/core/context';
import { tenantReadById, tenantWriteById } from '#/db/tenant-transaction';
import { servedRow } from '#/db/utils/served-columns';
import { updateStamps } from '#/db/utils/stamps';
import { storedObjectSize } from '#/lib/object-storage';
import type { AssemblyOutcome } from '#/lib/transloadit';
import { type BundleModel, bundlesTable } from '#/modules/bundle/bundle-db';
import { findBundleStorage, lockBundle, updateBundle } from '#/modules/bundle/bundle-queries';
import type { BundleVolumeState, bundleParamSchema } from '#/modules/bundle/bundle-schema';
import { getIsoDate } from '#/utils/iso-date';
import { log } from '#/utils/logger';

/** An Assembly's outcome, or a timeout the server calls itself. */
export type VolumeOutcome = AssemblyOutcome | { kind: 'failed'; failure: 'timeout' };

type BundleRef = z.infer<typeof bundleParamSchema>;

const dayMs = 24 * 60 * 60 * 1000;

const sumOf = (volumes: BundleVolumeState[], field: 'fileCount' | 'filesMissing' | 'bytes') =>
  volumes.reduce((sum, volume) => sum + volume[field], 0);

/** Failed once any volume failed, keeping the first failure; ready once every volume is stored. */
const bundleStatusOf = (bundle: BundleModel, volumes: BundleVolumeState[]) => {
  const failed = volumes.find(({ status }) => status === 'failed');
  if (failed) return { status: 'failed' as const, failure: bundle.failure ?? failed.failure };
  if (!volumes.every(({ status }) => status === 'stored')) return {};
  const readyAt = getIsoDate();
  return {
    status: 'ready' as const,
    readyAt,
    expiresAt: new Date(Date.parse(readyAt) + appConfig.retention.bundleDaysAfterReady * dayMs).toISOString(),
    fileCount: sumOf(volumes, 'fileCount'),
    filesMissing: sumOf(volumes, 'filesMissing'),
    totalBytes: sumOf(volumes, 'bytes'),
  };
};

/** Writes as the server and skips the mutation bus: its handlers take a request's actor, and the callback has none. */
const writeVolumes = async (ctx: DbContext, bundle: BundleModel, volumes: BundleVolumeState[]) =>
  updateBundle(ctx, { id: bundle.id, values: { volumes, ...bundleStatusOf(bundle, volumes), ...updateStamps(null) } });

/**
 * Applies a volume's outcome to its bundle; an outcome for a volume no longer uploading writes nothing.
 * @returns The bundle as served; undefined for a running outcome or a bundle that is gone.
 */
export async function settleBundleVolume(ref: BundleRef & { volume: number }, outcome: VolumeOutcome) {
  const { tenantId, organizationId, bundleId, volume } = ref;
  if (outcome.kind === 'running') return undefined;

  // The bucket is asked before the transaction: the row's lock is held only for the write.
  let storedBytes: number | null = null;
  if (outcome.kind === 'completed') {
    const row = await tenantReadById(tenantId, (tx) => findBundleStorage({ var: { db: tx } }, { id: bundleId, organizationId }));
    const key = row?.keys[String(volume)];
    storedBytes = row && key ? await storedObjectSize(row.bucketName, key) : null;
  }

  return tenantWriteById(tenantId, async (tx) => {
    const ctx = { var: { db: tx } };
    const bundle = await lockBundle(ctx, { id: bundleId, tenantId, organizationId });
    if (!bundle) return undefined;
    const current = bundle.volumes[volume - 1];
    if (current?.status !== 'uploading') return servedRow(bundlesTable, bundle);

    const settled: BundleVolumeState =
      outcome.kind === 'completed' && storedBytes !== null
        ? { ...current, status: 'stored', filesMissing: current.filesMissing + outcome.filesMissing, bytes: storedBytes }
        : { ...current, status: 'failed', failure: outcome.kind === 'failed' ? outcome.failure : 'zip_missing' };
    const updated = await writeVolumes(
      ctx,
      bundle,
      bundle.volumes.map((entry, index) => (index === volume - 1 ? settled : entry)),
    );
    log.info('Bundle volume settled', { bundleId, volume, status: settled.status, failure: settled.failure });
    return updated && servedRow(bundlesTable, updated);
  });
}

/**
 * Fails with `timeout` the volumes without an Assembly of a building bundle unchanged for over `idleMs`.
 * @returns The bundle as served; undefined for a bundle that is gone.
 */
export async function failIdleVolumes(ref: BundleRef, idleMs: number) {
  return tenantWriteById(ref.tenantId, async (tx) => {
    const ctx = { var: { db: tx } };
    const bundle = await lockBundle(ctx, { id: ref.bundleId, tenantId: ref.tenantId, organizationId: ref.organizationId });
    if (!bundle) return undefined;
    const idle = Date.now() - Date.parse(bundle.updatedAt ?? bundle.createdAt) > idleMs;
    const waiting = ({ status }: BundleVolumeState) => status === 'pending' || status === 'starting';
    if (bundle.status !== 'building' || !idle || !bundle.volumes.some(waiting)) return servedRow(bundlesTable, bundle);

    const volumes = bundle.volumes.map((volume) =>
      waiting(volume) ? { ...volume, status: 'failed' as const, failure: 'timeout' as const } : volume,
    );
    log.info('Bundle volumes that never started failed', { bundleId: bundle.id });
    const updated = await writeVolumes(ctx, bundle, volumes);
    return updated && servedRow(bundlesTable, updated);
  });
}
