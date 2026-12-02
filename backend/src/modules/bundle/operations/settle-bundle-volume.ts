import { and, eq } from 'drizzle-orm';
import { appConfig } from 'shared';
import type { DbContext } from '#/core/context';
import { tenantContextById, tenantReadById } from '#/db/tenant-context';
import { updateStamps } from '#/db/utils/stamps';
import { storedObjectSize } from '#/lib/object-storage';
import type { AssemblyOutcome } from '#/lib/transloadit';
import { type BundleModel, type BundleVolumeState, bundlesTable } from '#/modules/bundle/bundle-db';
import { lockBundle, updateBundle, withoutAssemblies } from '#/modules/bundle/bundle-queries';
import { getIsoDate } from '#/utils/iso-date';
import { log } from '#/utils/logger';

/** A volume's outcome as the settle takes it: an Assembly's, or a timeout the server calls itself. */
export type VolumeOutcome = AssemblyOutcome | { kind: 'failed'; failure: 'timeout' };

/** Which bundle, as the webhook's query and the refresh's row name it. */
export interface BundleRef {
  tenantId: string;
  organizationId: string;
  bundleId: string;
}

const dayMs = 24 * 60 * 60 * 1000;

const sumOf = (volumes: BundleVolumeState[], field: 'fileCount' | 'filesMissing' | 'bytes') =>
  volumes.reduce((sum, volume) => sum + volume[field], 0);

/** The row's status after its volumes changed: failed once any failed, with the first failure, ready once every one is stored. */
const bundleStatusOf = (bundle: BundleModel, volumes: BundleVolumeState[]) => {
  const failed = volumes.find(({ state }) => state === 'failed');
  if (failed) return { status: 'failed' as const, failure: bundle.failure ?? failed.failure };
  if (!volumes.every(({ state }) => state === 'stored')) return {};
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

/**
 * Writes a bundle's new volumes and the status they give it, as the server: no actor, and the stored `stx` stays, as for
 * every server-driven write. The creator's tab still fetches it, since a frame without an actor is never its own echo.
 * The mutation bus is not called: its handlers take a request's actor, and the webhook has none.
 */
const writeVolumes = async (ctx: DbContext, bundle: BundleModel, volumes: BundleVolumeState[]) =>
  updateBundle(ctx, { id: bundle.id, values: { volumes, ...bundleStatusOf(bundle, volumes), ...updateStamps(null) } });

/**
 * Applies a volume's outcome to its bundle: the one write behind the webhook and the refresh. A completed Assembly
 * stores the volume with the zip's size as the bucket reports it, and fails it when the bucket holds no zip. Only a
 * volume still uploading changes: a repeat, or an outcome for a volume settled before, writes nothing.
 * @returns The bundle as it is after the settle, without its secret column; undefined for a bundle that is gone.
 */
export async function settleBundleVolume(ref: BundleRef & { volume: number }, outcome: VolumeOutcome) {
  const { tenantId, organizationId, bundleId, volume } = ref;
  if (outcome.kind === 'running') return undefined;

  // The bucket is asked before the transaction, which holds the row's lock only for the write
  let storedBytes: number | null = null;
  if (outcome.kind === 'completed') {
    const [row] = await tenantReadById(tenantId, (tx) =>
      tx
        .select({ bucketName: bundlesTable.bucketName, keys: bundlesTable.keys })
        .from(bundlesTable)
        .where(and(eq(bundlesTable.id, bundleId), eq(bundlesTable.organizationId, organizationId))),
    );
    const key = row?.keys[String(volume)];
    storedBytes = row && key ? await storedObjectSize(row.bucketName, key) : null;
  }

  return tenantContextById(tenantId, async (tx) => {
    const ctx = { var: { db: tx } };
    const bundle = await lockBundle(ctx, { id: bundleId, tenantId, organizationId });
    if (!bundle) return undefined;
    const current = bundle.volumes[volume - 1];
    if (current?.state !== 'uploading') return withoutAssemblies(bundle);

    const settled: BundleVolumeState =
      outcome.kind === 'completed' && storedBytes !== null
        ? { ...current, state: 'stored', filesMissing: current.filesMissing + outcome.filesMissing, bytes: storedBytes }
        : { ...current, state: 'failed', failure: outcome.kind === 'failed' ? outcome.failure : 'zip_missing' };
    const updated = await writeVolumes(
      ctx,
      bundle,
      bundle.volumes.map((state, index) => (index === volume - 1 ? settled : state)),
    );
    log.info('Bundle volume settled', { bundleId, volume, state: settled.state, failure: settled.failure });
    return updated && withoutAssemblies(updated);
  });
}

/**
 * Fails, with `timeout`, the volumes of a building bundle that never got a packing job, once the bundle changed last
 * longer than `idleMs` ago: a browser that died between two starts, or a start that died before its job was recorded.
 * @returns The bundle as it is after, without its secret column; undefined for a bundle that is gone.
 */
export async function failIdleVolumes(ref: BundleRef, idleMs: number) {
  return tenantContextById(ref.tenantId, async (tx) => {
    const ctx = { var: { db: tx } };
    const bundle = await lockBundle(ctx, { id: ref.bundleId, tenantId: ref.tenantId, organizationId: ref.organizationId });
    if (!bundle) return undefined;
    const idle = Date.now() - Date.parse(bundle.updatedAt ?? bundle.createdAt) > idleMs;
    const waiting = ({ state }: BundleVolumeState) => state === 'pending' || state === 'starting';
    if (bundle.status !== 'building' || !idle || !bundle.volumes.some(waiting)) return withoutAssemblies(bundle);

    const volumes = bundle.volumes.map((volume) => (waiting(volume) ? { ...volume, state: 'failed' as const, failure: 'timeout' as const } : volume));
    log.info('Bundle volumes that never started failed', { bundleId: bundle.id });
    const updated = await writeVolumes(ctx, bundle, volumes);
    return updated && withoutAssemblies(updated);
  });
}
