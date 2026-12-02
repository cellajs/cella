import type { z } from '@hono/zod-openapi';
import { bundlePathKey, isSafeBundlePath, safeFileName } from 'shared/bundle/entries';
import { bundleReservedPaths } from 'shared/bundle/finish-bundle';
import { bundleLimits, bundleStartWindowMs } from 'shared/bundle/limits';
import { isSignableFile, variantKeyOf } from 'shared/utils/storage-key';
import type { ActorContext, OrgContext } from '#/core/context';
import { AppError } from '#/core/error';
import { assertNoWriteBetween, preconditionWhere } from '#/core/preconditions';
import { tenantContext } from '#/db/tenant-context';
import { updateStamps } from '#/db/utils/stamps';
import { dispatchMutation } from '#/lib/mutation-bus';
import { type CreatedAssembly, cancelAssembly, createBundleAssembly, TransloaditError } from '#/lib/transloadit';
import { withActorRef } from '#/modules/actors/actor-refs';
import { findAttachmentsByIds } from '#/modules/attachment/attachment-queries';
import { getFetchUrlFromKey } from '#/modules/attachment/helpers/signed-url';
import { readableAttachmentIds } from '#/modules/attachment/operations/get-presigned-urls';
import { type BundleAssembly, type BundleModel, type BundleVolumeState, bundlesTable } from '#/modules/bundle/bundle-db';
import { lockBundle, updateBundle, withoutAssemblies } from '#/modules/bundle/bundle-queries';
import { bundleContract, type bundleStartVolumeBodySchema } from '#/modules/bundle/bundle-schema';
import { assertBundlesAvailable, bundleRequestRefused, bundleStateRefused } from '#/modules/bundle/helpers/bundle-refusals';
import { bundleNotifyUrl, bundleVolumeKey } from '#/modules/bundle/helpers/bundle-storage';
import { accessFrom } from '#/permissions/access';
import { getValidProduct } from '#/permissions/get-valid-product';
import { newHashedToken } from '#/utils/hash-token';
import { getIsoDate } from '#/utils/iso-date';
import { log } from '#/utils/logger';

type StartVolumeInput = z.infer<typeof bundleStartVolumeBodySchema>;

/** Paths the browser writes into volume 1 itself: a file there would clash with them. */
const reservedPathKeys = new Set(bundleReservedPaths.map(bundlePathKey));

/** Refuses an unsafe, reserved or repeated path in any letter case, and a file named twice, which the packer would fetch and zip twice. */
const assertFiles = (files: StartVolumeInput['files']) => {
  const paths = new Set<string>();
  const named = new Set<string>();
  for (const { attachmentId, variant, path } of files) {
    if (!isSafeBundlePath(path)) throw bundleRequestRefused('unsafe_path');
    const key = bundlePathKey(path);
    const file = `${attachmentId}:${variant}`;
    if (reservedPathKeys.has(key)) throw bundleRequestRefused('reserved_path');
    if (paths.has(key)) throw bundleRequestRefused('duplicate_path');
    if (named.has(file)) throw bundleRequestRefused('duplicate_file');
    paths.add(key);
    named.add(file);
  }
};

type BundleWrite = Partial<Pick<BundleModel, 'status' | 'volumes' | 'keys'>>;

/**
 * A write of the start: its public fields go through the server's update ops and store the server's `stx`. The creating
 * tab then takes the frame for no echo of its own and fetches the row. Dispatches `bundle.updated`.
 * @throws AppError 412 when a write landed between the read and `where`.
 */
async function writeStart(
  txCtx: ActorContext,
  bundle: BundleModel,
  ops: BundleWrite,
  assemblies: BundleModel['assemblies'],
  where?: ReturnType<typeof preconditionWhere>,
) {
  const resolved = bundleContract.resolveServerUpdateOps(bundle, ops);
  const values = resolved.changed ? { ...resolved.values, stx: resolved.stx } : {};
  const updated = await updateBundle(txCtx, { id: bundle.id, values: { ...values, assemblies, ...updateStamps(txCtx.var.actor.id) }, where });
  if (!updated) {
    assertNoWriteBetween(txCtx, 'bundle', bundle.id);
    throw new AppError(404, 'not_found', 'warn', { entityType: 'bundle' });
  }
  await dispatchMutation(txCtx, 'bundle.updated', {
    before: [bundle],
    after: [updated],
    changedFields: [resolved.changed ? resolved.acceptedFieldNames : []],
  });
  return updated;
}

/** A volume the caller holds the start of: the bundle as the claim left it, the files to fetch and the job's token. */
interface Claim {
  bundle: BundleModel;
  files: { path: string; key: string; bucketName: string }[];
  storeKey: string;
  token: { raw: string; hash: string };
}

/**
 * The first step, in one transaction: checks the caller, the bundle, the volume and every file, then marks the volume
 * `starting` with the token's hash as its claim and records its zip's key, which the deletion of the bundle then
 * always finds. A volume that is uploading answers its upload target and claims nothing.
 */
async function claimVolume(ctx: OrgContext, bundleId: string, { volume, files, textCount, textBytes }: StartVolumeInput) {
  return tenantContext(ctx, async (txCtx): Promise<Claim | { target: { tusUrl: string; assemblyUrl: string; bundle: BundleModel } }> => {
    const { entity } = await getValidProduct(txCtx, bundleId, 'bundle', 'read', { forUpdate: true });
    // A system admin reads every bundle, and a volume packs the files the caller reads: only the creator starts one
    if (entity.createdBy !== ctx.var.actor.id) throw new AppError(404, 'not_found', 'warn', { entityType: 'bundle' });
    assertBundlesAvailable();
    const bundle = await lockBundle(txCtx, { id: bundleId, tenantId: ctx.var.tenantId, organizationId: ctx.var.organization.id });
    if (!bundle) throw new AppError(404, 'not_found', 'warn', { entityType: 'bundle' });
    if (bundle.status !== 'draft' && bundle.status !== 'building') throw bundleStateRefused(bundle.status);
    const current = bundle.volumes[volume - 1];
    if (!current) throw bundleRequestRefused('volume_out_of_range');

    const started = bundle.assemblies[String(volume)];
    if (current.state === 'uploading' && started?.tusUrl && started.statusUrl)
      return { target: { tusUrl: started.tusUrl, assemblyUrl: started.statusUrl, bundle } };
    if (current.state !== 'pending') throw bundleStateRefused(current.state);
    if (Date.now() - Date.parse(bundle.createdAt) > bundleStartWindowMs) throw bundleStateRefused('start_window_passed');

    const ids = [...new Set(files.map(({ attachmentId }) => attachmentId))];
    const attachments = ids.length ? await findAttachmentsByIds(txCtx, { ids }) : [];
    const readable = readableAttachmentIds(accessFrom(ctx), attachments);
    const byId = new Map(attachments.map((attachment) => [attachment.id, attachment]));
    // One answer for missing and unreadable files alike, naming none of them
    const notFound = () => new AppError(404, 'not_found', 'warn', { entityType: 'attachment' });
    const readFiles = files.map((file) => {
      const attachment = byId.get(file.attachmentId);
      if (!attachment || !readable.has(attachment.id)) throw notFound();
      return { file, attachment };
    });
    // A file the caller reads but no signed link reaches, such as a shared seed file or an upload still on a device, is
    // left out and counted: its row was read already, so naming it tells the caller nothing new
    const resolved = readFiles
      .filter(({ file, attachment }) => isSignableFile(attachment, file.variant))
      .map(({ file, attachment }) => ({
        path: file.path,
        key: variantKeyOf(attachment.keys, file.variant),
        bucketName: attachment.bucketName,
        size: attachment.size,
      }));
    if (resolved.length === 0 && textCount === 0) throw bundleRequestRefused('empty_volume');
    const bytes = resolved.reduce((sum, { size }) => sum + size, textBytes);
    if (bytes > bundleLimits.bytesPerVolume) throw bundleRequestRefused('volume_too_large');

    const token = newHashedToken();
    const storeKey = bundleVolumeKey(bundle, volume);
    const startedAt = getIsoDate();
    const claimed: BundleVolumeState = {
      state: 'starting',
      fileCount: files.length,
      textCount,
      filesMissing: files.length - resolved.length,
      bytes,
      failure: null,
      startedAt,
    };
    const written = await writeStart(
      txCtx,
      bundle,
      {
        status: 'building',
        volumes: bundle.volumes.with(volume - 1, claimed),
        keys: { ...bundle.keys, [volume]: storeKey },
      },
      { ...bundle.assemblies, [volume]: { tokenHash: token.hash, startedAt } },
      preconditionWhere(ctx, bundlesTable),
    );
    return { bundle: written, files: resolved, storeKey, token };
  });
}

/**
 * The last step, in a transaction of its own: writes the Assembly and marks the volume uploading, only while the claim
 * still holds. A bundle deleted or failed meanwhile, or a claim another start took, answers undefined.
 */
async function recordAssembly(ctx: OrgContext, claim: Claim, volume: number, assembly: CreatedAssembly) {
  return tenantContext(ctx, async (txCtx) => {
    const bundle = await lockBundle(txCtx, { id: claim.bundle.id, tenantId: ctx.var.tenantId, organizationId: ctx.var.organization.id });
    const held = bundle?.assemblies[String(volume)];
    const current = bundle?.volumes[volume - 1];
    if (!bundle || !held || current?.state !== 'starting' || held.tokenHash !== claim.token.hash) return undefined;
    const recorded: BundleAssembly = { ...held, assemblyId: assembly.assemblyId, statusUrl: assembly.statusUrl, tusUrl: assembly.tusUrl };
    const volumes = bundle.volumes.with(volume - 1, { ...current, state: 'uploading' });
    return writeStart(txCtx, bundle, { volumes }, { ...bundle.assemblies, [volume]: recorded });
  });
}

/** Gives a claimed volume back as pending when no Assembly came of its start, while the claim still holds; its zip key stays. */
async function releaseClaim(ctx: OrgContext, claim: Claim, volume: number) {
  await tenantContext(ctx, async (txCtx) => {
    const bundle = await lockBundle(txCtx, { id: claim.bundle.id, tenantId: ctx.var.tenantId, organizationId: ctx.var.organization.id });
    const held = bundle?.assemblies[String(volume)];
    if (bundle?.volumes[volume - 1]?.state !== 'starting' || held?.tokenHash !== claim.token.hash) return;
    const pending: BundleVolumeState = { state: 'pending', fileCount: 0, textCount: 0, filesMissing: 0, bytes: 0, failure: null, startedAt: null };
    const { [String(volume)]: _released, ...assemblies } = bundle.assemblies;
    await writeStart(txCtx, bundle, { volumes: bundle.volumes.with(volume - 1, pending) }, assemblies);
  });
}

/**
 * Starts the packing of one volume of a bundle, in three steps so no transaction waits on Transloadit: a claim of the
 * volume with every check and its zip's key, the Assembly created with params that never leave the server, and the
 * Assembly recorded while the claim holds. A second start during the first is refused, and one after it answers the
 * same upload target. Sizes come from the attachment rows.
 * @returns Where the browser uploads the volume's text entries, and the bundle as the start left it.
 * @throws AppError 404 for a bundle the caller did not create, and for any file the caller may not read or that does
 * not exist, whichever it is; 409 `bundle_state` for a bundle that is ready or failed, past its start window, or a volume
 * another start holds or that is done; 400 `invalid_request` for a path, a file named twice, a volume number, a cap the
 * request breaks, or a volume left with no file and no text; 503 `bundle_unavailable`, with `reason: 'packer_refused'`
 * when Transloadit refuses the job.
 */
export async function startBundleVolumeOp(ctx: OrgContext, bundleId: string, input: StartVolumeInput) {
  const { volume, files, textCount, textBytes } = input;
  if (files.length === 0 && textCount === 0) throw bundleRequestRefused('empty_volume');
  assertFiles(files);

  const claim = await claimVolume(ctx, bundleId, input);
  if ('target' in claim) return { ...claim.target, bundle: await withActorRef(ctx, withoutAssemblies(claim.target.bundle)) };

  let assembly: CreatedAssembly | null;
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
    await releaseClaim(ctx, claim, volume);
    if (error instanceof RangeError) throw bundleRequestRefused('params_too_large');
    log.warn('Bundle volume could not start its Assembly', { bundleId, volume, code: error instanceof TransloaditError ? error.code : 'unknown' });
    // Not `service_unavailable`: the client reads that as the API being down and raises its down alert
    throw new AppError(503, 'bundle_unavailable', 'warn', { entityType: 'bundle', meta: { reason: 'packer_refused' } });
  }
  if (!assembly) {
    await releaseClaim(ctx, claim, volume);
    throw new AppError(503, 'bundle_unavailable', 'warn', { entityType: 'bundle' });
  }

  let recorded: BundleModel | undefined;
  try {
    recorded = await recordAssembly(ctx, claim, volume, assembly);
  } catch (error) {
    await cancelAssembly(assembly.statusUrl);
    throw error;
  }
  if (!recorded) {
    await cancelAssembly(assembly.statusUrl);
    throw bundleStateRefused('claim_lost');
  }

  log.info('Bundle volume started', { bundleId, volume, files: files.length, textCount });
  return { tusUrl: assembly.tusUrl, assemblyUrl: assembly.statusUrl, bundle: await withActorRef(ctx, withoutAssemblies(recorded)) };
}
