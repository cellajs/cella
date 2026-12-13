// review status:unreviewed

import type { z } from '@hono/zod-openapi';
import { isSignableKey } from 'shared/storage-key';
import type { OrgContext } from '#/core/context';
import { isObjectStorageConfigured } from '#/lib/object-storage';
import { recordSecurityEvent } from '#/modules/activities/record-security-event';
import { getSignedUrlFromKey } from '#/modules/attachment/helpers/signed-url';
import type { bundleDownloadBodySchema } from '#/modules/bundle/bundle-schema';
import { bundleRequestRefused, bundleStatusRefused, bundleUnavailable } from '#/modules/bundle/helpers/bundle-refusals';
import { bundleVolumeFileName } from '#/modules/bundle/helpers/bundle-storage';
import { getValidProduct } from '#/permissions/get-valid-product';
import { isExpiredDate } from '#/utils/is-expired-date';

/** Long enough to start the download; a browser that needs the URL again asks for a new one. */
const downloadUrlSeconds = 5 * 60;

/**
 * Signs a URL to one volume's zip of a ready bundle.
 * @throws AppError 404 for a bundle the caller may not read.
 * @throws AppError 409 `bundle_status` for a bundle not ready, or past `expiresAt` while the nightly expiry has not run.
 * @throws AppError 400 `invalid_request` for a volume the bundle does not have.
 * @throws AppError 503 `bundle_unavailable` without object storage keys.
 */
export async function downloadBundleOp(ctx: OrgContext, bundleId: string, { volume }: z.infer<typeof bundleDownloadBodySchema>) {
  if (!isObjectStorageConfigured()) throw bundleUnavailable();
  const { entity } = await getValidProduct(ctx, bundleId, 'bundle', 'read');
  if (entity.status !== 'ready') throw bundleStatusRefused(entity.status);
  if (!entity.expiresAt || isExpiredDate(entity.expiresAt)) throw bundleStatusRefused('expired');
  const key = entity.keys[String(volume)];
  if (!key || !isSignableKey(key, entity.bucketName, entity.organizationId)) {
    throw bundleRequestRefused('volume_out_of_range');
  }

  const url = await getSignedUrlFromKey(key, {
    bucketName: entity.bucketName,
    contentType: 'application/zip',
    filename: bundleVolumeFileName(entity.name, volume),
    expiresIn: downloadUrlSeconds,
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
