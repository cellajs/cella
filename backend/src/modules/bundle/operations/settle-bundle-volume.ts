// review:unreviewed

import type { z } from '@hono/zod-openapi';
import { appConfig } from 'shared';
import type { DbContext } from '#/core/context';
import { tenantWriteById } from '#/db/tenant-transaction';
import { servedRow } from '#/db/utils/served-columns';
import { updateStamps } from '#/db/utils/stamps';
import { dispatchMutation } from '#/lib/mutation-bus';
import { storedObjectSize } from '#/lib/object-storage';
import type { AssemblyOutcome } from '#/lib/transloadit';
import { type BundleModel, bundlesTable } from '#/modules/bundle/bundle-db';
import { lockBundle, updateBundle } from '#/modules/bundle/bundle-queries';
import type { BundleVolumeState, bundleParamSchema, ServedBundle } from '#/modules/bundle/bundle-schema';
import { getIsoDate } from '#/utils/iso-date';
import { log } from '#/utils/logger';

/** An Assembly's outcome, or a timeout the server calls itself. */
export type VolumeOutcome = AssemblyOutcome | { kind: 'failed'; failure: 'timeout' };

type BundleRef = z.infer<typeof bundleParamSchema>;

const dayMs = 24 * 60 * 60 * 1000;

const sumOf = (volumes: BundleVolumeState[], field: 'fileCount' | 'filesMissing' | 'bytes') =>
  volumes.reduce((sum, volume) => sum + volume[field], 0);

/** Failed once any volume failed; ready at `at` once every volume is stored. */
const bundleStatusOf = (volumes: BundleVolumeState[], at: string) => {
  if (volumes.some(({ status }) => status === 'failed')) return { status: 'failed' as const };
  if (!volumes.every(({ status }) => status === 'stored')) return {};
  return {
    status: 'ready' as const,
    expiresAt: new Date(Date.parse(at) + appConfig.retention.bundleDaysAfterReady * dayMs).toISOString(),
    fileCount: sumOf(volumes, 'fileCount'),
    filesMissing: sumOf(volumes, 'filesMissing'),
    totalBytes: sumOf(volumes, 'bytes'),
  };
};

/** Writes as the server and dispatches `bundle.updated`; undefined for a bundle that is gone. */
const writeVolumes = async (ctx: DbContext, bundle: BundleModel, volumes: BundleVolumeState[]) => {
  const at = getIsoDate();
  const updated = await updateBundle(ctx, { id: bundle.id, values: { volumes, ...bundleStatusOf(volumes, at), ...updateStamps(null, at) } });
  if (updated) await dispatchMutation(ctx, 'bundle.updated', { before: [bundle], after: [updated] });
  return updated;
};

const waiting = ({ status }: BundleVolumeState) => status === 'pending' || status === 'starting';

/** Whether a building bundle unchanged for over `idleMs` holds volumes without an Assembly. */
export const hasIdleVolumes = (bundle: Pick<BundleModel, 'status' | 'volumes' | 'createdAt' | 'updatedAt'>, idleMs: number) =>
  bundle.status === 'building' && Date.now() - Date.parse(bundle.updatedAt ?? bundle.createdAt) > idleMs && bundle.volumes.some(waiting);

/**
 * Applies a volume's outcome to its bundle; an outcome for a volume no longer uploading writes nothing.
 * @param storage Where the volume's zip is; a completed outcome without a `key` fails the volume as `zip_missing`.
 * @returns The bundle as served; undefined for a running outcome or a bundle that is gone.
 */
export async function settleBundleVolume(
  ref: BundleRef & { volume: number },
  outcome: VolumeOutcome,
  { bucketName, key }: { bucketName: string; key: string | undefined },
): Promise<ServedBundle | undefined> {
  const { tenantId, organizationId, bundleId, volume } = ref;
  if (outcome.kind === 'running') return undefined;

  // The bucket is asked before the transaction: the row's lock is held only for the write.
  const storedBytes = outcome.kind === 'completed' && key ? await storedObjectSize(bucketName, key) : null;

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
export async function failIdleVolumes(ref: BundleRef, idleMs: number): Promise<ServedBundle | undefined> {
  return tenantWriteById(ref.tenantId, async (tx) => {
    const ctx = { var: { db: tx } };
    const bundle = await lockBundle(ctx, { id: ref.bundleId, tenantId: ref.tenantId, organizationId: ref.organizationId });
    if (!bundle) return undefined;
    if (!hasIdleVolumes(bundle, idleMs)) return servedRow(bundlesTable, bundle);

    const volumes = bundle.volumes.map((volume) =>
      waiting(volume) ? { ...volume, status: 'failed' as const, failure: 'timeout' as const } : volume,
    );
    log.info('Bundle volumes that never started failed', { bundleId: bundle.id });
    const updated = await writeVolumes(ctx, bundle, volumes);
    return updated && servedRow(bundlesTable, updated);
  });
}
