import type { z } from '@hono/zod-openapi';
import { isSignableKey } from 'shared/storage-key';
import type { OrgContext } from '#/core/context';
import { isObjectStorageConfigured } from '#/lib/object-storage';
import { recordSecurityEvent } from '#/modules/activities/record-security-event';
import { getSignedUrlFromKey } from '#/modules/attachment/helpers/signed-url';
import type { bundleDownloadBodySchema } from '#/modules/bundle/bundle-schema';
import { bundleRequestRefused, bundleStateRefused, bundleUnavailable } from '#/modules/bundle/helpers/bundle-refusals';
import { bundleVolumeFileName } from '#/modules/bundle/helpers/bundle-storage';
import { getOwnBundle } from '#/modules/bundle/operations/get-bundle';

/** Long enough to start the download; a browser that needs it again asks again. */
const downloadLinkSeconds = 5 * 60;

/**
 * Signs a link to one volume's zip of a ready bundle, which saves under the bundle's name and the volume number, and
 * records the download as a security event.
 * @throws AppError 404 for a bundle that is not the caller's; 409 `bundle_state` unless it is ready, and past its
 * `expiresAt` though the nightly expiry has not ended it yet; 400 `invalid_request` for a volume it does not have; 503
 * `bundle_unavailable` without object storage keys.
 */
export async function downloadBundleOp(ctx: OrgContext, bundleId: string, { volume }: z.infer<typeof bundleDownloadBodySchema>) {
  if (!isObjectStorageConfigured()) throw bundleUnavailable();
  const entity = await getOwnBundle(ctx, bundleId);
  if (entity.status !== 'ready') throw bundleStateRefused(entity.status);
  if (!entity.expiresAt || Date.parse(entity.expiresAt) <= Date.now()) throw bundleStateRefused('expired');
  const key = entity.keys[String(volume)];
  if (!key || !isSignableKey(key, entity.bucketName, entity.organizationId)) {
    throw bundleRequestRefused('volume_out_of_range');
  }

  const url = await getSignedUrlFromKey(key, {
    bucketName: entity.bucketName,
    contentType: 'application/zip',
    filename: bundleVolumeFileName(entity.name, volume),
    expiresIn: downloadLinkSeconds,
  });
  await recordSecurityEvent('bundle.downloaded', {
    outcome: 'success',
    subject: { entityType: 'bundle', id: entity.id },
    tenantId: entity.tenantId,
    organizationId: entity.organizationId,
    details: { volume },
  });
  return { url };
}
