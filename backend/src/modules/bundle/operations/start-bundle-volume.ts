// review:unreviewed

import type { z } from '@hono/zod-openapi';
import { appConfig, isBoundRow } from 'shared';
import { bundlePathKey, isSafeBundlePath, safeFileName } from 'shared/bundle/entries';
import { bundleLimits } from 'shared/bundle/limits';
import { bundleReservedPaths } from 'shared/bundle/manifest';
import { isSignableFile, variantKeyOf } from 'shared/storage-key';
import type { ActorContext, DbContext, OrgContext } from '#/core/context';
import { AppError } from '#/core/error';
import { tenantWrite } from '#/db/tenant-transaction';
import { servedRow } from '#/db/utils/served-columns';
import { updateStamps } from '#/db/utils/stamps';
import { dispatchMutation } from '#/lib/mutation-bus';
import { type CreatedAssembly, cancelAssembly, createBundleAssembly, TransloaditError } from '#/lib/transloadit';
import { withActorRef } from '#/modules/actors/actor-refs';
import { getFetchUrlFromKey } from '#/modules/attachment/helpers/signed-url';
import { type BundleAssembly, type BundleModel, bundlesTable, pendingVolume } from '#/modules/bundle/bundle-db';
import { findBundleStorage, lockBundle, updateBundle } from '#/modules/bundle/bundle-queries';
import type { BundleResponse, BundleVolumeState, bundleStartVolumeBodySchema } from '#/modules/bundle/bundle-schema';
import { bundleRequestRefused, bundleStatusRefused, bundleUnavailable, requireBundlesAvailable } from '#/modules/bundle/helpers/bundle-refusals';
import { bundleNotifyUrl, bundleVolumeKey } from '#/modules/bundle/helpers/bundle-storage';
import { getValidProduct } from '#/permissions/get-valid-product';
import { partitionByPermission } from '#/permissions/split-by-permission';
import { newHashedToken } from '#/utils/hash-token';
import { getIsoDate } from '#/utils/iso-date';
import { log } from '#/utils/logger';

type StartVolumeInput = z.infer<typeof bundleStartVolumeBodySchema>;

/** Window from a bundle's create for its volumes to start: half of `unfinishedDays`, which leaves each zip the other half to finish. */
const bundleStartWindowMs = (appConfig.retention.unfinishedDays * 24 * 60 * 60 * 1000) / 2;

/** Paths the browser writes into volume 1 itself, which no file may take. */
const reservedPathKeys = new Set(bundleReservedPaths.map(bundlePathKey));

/** Paths compare in any letter case, and a file named twice is refused: the packer would fetch and zip it twice. */
const requireSafeFiles = (files: StartVolumeInput['files']) => {
  const paths = new Set<string>();
  const named = new Set<string>();
  for (const { attachmentId, path } of files) {
    if (!isSafeBundlePath(path)) throw bundleRequestRefused('unsafe_path');
    const key = bundlePathKey(path);
    if (reservedPathKeys.has(key)) throw bundleRequestRefused('reserved_path');
    if (paths.has(key)) throw bundleRequestRefused('duplicate_path');
    if (named.has(attachmentId)) throw bundleRequestRefused('duplicate_file');
    paths.add(key);
    named.add(attachmentId);
  }
};

type BundleWrite = Partial<Pick<BundleModel, 'volumes' | 'keys' | 'assemblies'>>;

/** Writes a step of the start: fields only the server writes, which leave the stored `stx` alone. */
async function writeStart(txCtx: ActorContext, bundle: BundleModel, values: BundleWrite) {
  const updated = await updateBundle(txCtx, { id: bundle.id, values: { ...values, ...updateStamps(txCtx.var.actor.id) } });
  if (!updated) throw new AppError(404, 'not_found', 'warn', { entityType: 'bundle' });
  await dispatchMutation(txCtx, 'bundle.updated', { before: [bundle], after: [updated] });
  return updated;
}

/** A volume whose start this request holds, with the bundle as the claim left it. */
interface Claim {
  bundle: BundleModel;
  volume: number;
  files: { path: string; key: string; bucketName: string }[];
  storeKey: string;
  token: { raw: string; hash: string };
}

/**
 * Claims the volume and records its zip key before any Assembly exists: a bundle's deletion always finds the zip.
 * A volume already uploading answers its upload target and claims nothing.
 */
async function claimVolume(ctx: OrgContext, bundleId: string, { volume, files, textCount, textBytes }: StartVolumeInput) {
  return tenantWrite(ctx, async (txCtx): Promise<Claim | { target: { tusUrl: string; assemblyUrl: string; bundle: BundleModel } }> => {
    const { entity } = await getValidProduct(txCtx, bundleId, 'bundle', 'read', { forUpdate: true });
    requireBundlesAvailable();
    // The served row lacks the secret column; the lock above holds the row this read finds
    const bundle = { ...entity, assemblies: (await findBundleStorage(txCtx, entity))?.assemblies ?? {} };
    if (bundle.status !== 'building') throw bundleStatusRefused(bundle.status);
    const current = bundle.volumes[volume - 1];
    if (!current) throw bundleRequestRefused('volume_out_of_range');

    const started = bundle.assemblies[String(volume)];
    if (current.status === 'uploading' && started) return { target: { tusUrl: started.tusUrl, assemblyUrl: started.statusUrl, bundle } };
    if (current.status !== 'pending') throw bundleStatusRefused(current.status);
    if (Date.now() - Date.parse(bundle.createdAt) > bundleStartWindowMs) throw bundleStatusRefused('start_window_passed');

    const { allowed } = await partitionByPermission(
      txCtx,
      'read',
      'attachment',
      files.map(({ attachmentId }) => attachmentId),
    );
    const byId = new Map(allowed.map((attachment) => [attachment.id, attachment]));
    const readFiles = files.map((file) => {
      const attachment = byId.get(file.attachmentId);
      // One answer for missing, unreadable and bound files alike, naming none of them
      if (!attachment || isBoundRow('attachment', attachment)) throw new AppError(404, 'not_found', 'warn', { entityType: 'attachment' });
      return { file, attachment };
    });
    // A readable file no signed URL reaches is left out and counted: the caller could read its row anyway.
    const resolved = readFiles
      .filter(({ attachment }) => isSignableFile(attachment, 'original'))
      .map(({ file, attachment }) => ({
        path: file.path,
        key: variantKeyOf(attachment.keys, 'original'),
        bucketName: attachment.bucketName,
        size: attachment.size,
      }));
    if (resolved.length === 0 && textCount === 0) throw bundleRequestRefused('empty_volume');
    const bytes = resolved.reduce((sum, { size }) => sum + size, textBytes);
    if (bytes > bundleLimits.bytesPerVolume) throw bundleRequestRefused('volume_too_large');

    const token = newHashedToken();
    const storeKey = bundleVolumeKey(bundle, volume);
    const claimed: BundleVolumeState = {
      status: 'starting',
      fileCount: files.length,
      textCount,
      filesMissing: files.length - resolved.length,
      bytes,
      failure: null,
      startedAt: getIsoDate(),
    };
    const written = await writeStart(txCtx, bundle, {
      volumes: bundle.volumes.with(volume - 1, claimed),
      keys: { ...bundle.keys, [volume]: storeKey },
    });
    return { bundle: written, volume, files: resolved, storeKey, token };
  });
}

/** Locks the bundle; undefined when the bundle was deleted or its volume left `starting` meanwhile. */
async function lockHeldClaim(txCtx: DbContext, ctx: OrgContext, { bundle: { id }, volume }: Claim) {
  const bundle = await lockBundle(txCtx, { id, tenantId: ctx.var.tenantId, organizationId: ctx.var.organization.id });
  const current = bundle?.volumes[volume - 1];
  if (!bundle || current?.status !== 'starting') return undefined;
  return { bundle, current };
}

/** Records the Assembly and marks the volume uploading, only while the claim holds. */
async function recordAssembly(ctx: OrgContext, claim: Claim, assembly: CreatedAssembly) {
  return tenantWrite(ctx, async (txCtx) => {
    const locked = await lockHeldClaim(txCtx, ctx, claim);
    if (!locked) return undefined;
    const { bundle, current } = locked;
    const { assemblyId, statusUrl, tusUrl } = assembly;
    const recorded: BundleAssembly = { tokenHash: claim.token.hash, assemblyId, statusUrl, tusUrl };
    const volumes = bundle.volumes.with(claim.volume - 1, { ...current, status: 'uploading' });
    return writeStart(txCtx, bundle, { volumes, assemblies: { ...bundle.assemblies, [claim.volume]: recorded } });
  });
}

/** Sets a claimed volume back to pending while the claim holds; its zip key stays. */
async function releaseClaim(ctx: OrgContext, claim: Claim) {
  await tenantWrite(ctx, async (txCtx) => {
    const locked = await lockHeldClaim(txCtx, ctx, claim);
    if (!locked) return;
    await writeStart(txCtx, locked.bundle, { volumes: locked.bundle.volumes.with(claim.volume - 1, pendingVolume) });
  });
}

/**
 * Starts one volume's packing; no transaction waits on Transloadit, and the Assembly params never leave the server.
 * @throws AppError 404 for a bundle the caller may not read, and alike for a missing, unreadable or bound file.
 * @throws AppError 409 `bundle_status` for a bundle that is ready or failed or past its start window.
 * @throws AppError 409 `bundle_status` for a volume another start holds or that is done.
 * @throws AppError 400 `invalid_request` for a refused path, a file named twice or a volume number out of range.
 * @throws AppError 400 `invalid_request` for a cap the request breaks, or a volume with no file and no text.
 * @throws AppError 503 `bundle_unavailable`, with `reason: 'packer_refused'` when Transloadit refuses the Assembly.
 */
export async function startBundleVolumeOp(
  ctx: OrgContext,
  bundleId: string,
  input: StartVolumeInput,
): Promise<{ tusUrl: string; assemblyUrl: string; bundle: BundleResponse }> {
  const { volume, files, textCount, textBytes } = input;
  requireSafeFiles(files);

  const claim = await claimVolume(ctx, bundleId, input);
  if ('target' in claim) return { ...claim.target, bundle: await withActorRef(ctx, servedRow(bundlesTable, claim.target.bundle)) };

  let assembly: CreatedAssembly;
  try {
    const imports = await Promise.all(
      claim.files.map(async ({ path, key, bucketName }) => ({ url: await getFetchUrlFromKey(key, bucketName), path })),
    );
    assembly = await createBundleAssembly({
      imports,
      textCount,
      textBytes,
      notifyUrl: bundleNotifyUrl(claim.bundle, volume, claim.token.raw),
      storeKey: claim.storeKey,
      archiveName: safeFileName(`${claim.bundle.name}-${volume}`),
    });
  } catch (error) {
    await releaseClaim(ctx, claim);
    if (error instanceof RangeError) throw bundleRequestRefused('params_too_large');
    log.warn('Bundle volume could not start its Assembly', { bundleId, volume, code: error instanceof TransloaditError ? error.code : 'unknown' });
    throw bundleUnavailable('packer_refused');
  }

  let recorded: BundleModel | undefined;
  try {
    recorded = await recordAssembly(ctx, claim, assembly);
  } catch (error) {
    await cancelAssembly(assembly.statusUrl);
    throw error;
  }
  if (!recorded) {
    await cancelAssembly(assembly.statusUrl);
    throw bundleStatusRefused('claim_lost');
  }

  log.info('Bundle volume started', { bundleId, volume, files: files.length, textCount });
  return { tusUrl: assembly.tusUrl, assemblyUrl: assembly.statusUrl, bundle: await withActorRef(ctx, servedRow(bundlesTable, recorded)) };
}
