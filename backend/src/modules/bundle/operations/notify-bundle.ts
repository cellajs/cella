// review:unreviewed

import type { z } from '@hono/zod-openapi';
import { AppError } from '#/core/app-error';
import { tenantReadById } from '#/db/tenant-transaction';
import { parseAssemblyStatus, verifyCallbackSignature } from '#/lib/transloadit';
import { findBundleStorage } from '#/modules/bundle/bundle-queries';
import type { bundleNotifyFormSchema, bundleNotifyQuerySchema } from '#/modules/bundle/bundle-schema';
import { assemblyOutcome } from '#/modules/bundle/helpers/bundle-assembly';
import { settleBundleVolume } from '#/modules/bundle/operations/settle-bundle-volume';
import type { organizationParamSchema } from '#/schemas';
import { hashToken } from '#/utils/hash-token';
import { safeEqual } from '#/utils/safe-equal';

type NotifyInput = z.infer<typeof organizationParamSchema> & z.infer<typeof bundleNotifyQuerySchema> & z.infer<typeof bundleNotifyFormSchema>;

const rejected = (reason: 'signature' | 'token' | 'assembly') =>
  new AppError(401, 'unauthorized', 'warn', { entityType: 'bundle', meta: { reason } });

/**
 * A deleted bundle or a volume settled before changes nothing and responds as done: Transloadit retries a rejection.
 * @throws AppError 401 `unauthorized` for a signature, token or Assembly id that does not match, or a missing bundle.
 * @throws AppError 400 `invalid_request` for a `transloadit` field that is no Assembly status.
 */
export async function notifyBundleOp({ organizationId, bundleId, volume, token, transloadit, signature }: NotifyInput) {
  if (!verifyCallbackSignature(transloadit, signature)) throw rejected('signature');

  const row = await tenantReadById(organizationId, (tx) => findBundleStorage({ var: { db: tx } }, { id: bundleId, organizationId }));
  const assembly = row?.assemblies[String(volume)];
  if (!row || !assembly || !safeEqual(assembly.tokenHash, hashToken(token))) throw rejected('token');

  const status = parseAssemblyStatus(transloadit);
  if (!status) throw new AppError(400, 'invalid_request', 'warn', { entityType: 'bundle', meta: { reason: 'status' } });
  if (status.assembly_id !== assembly.assemblyId) throw rejected('assembly');
  if (row.deletedAt) return;

  await settleBundleVolume({ organizationId, bundleId, volume }, assemblyOutcome(status), {
    bucketName: row.bucketName,
    key: row.keys[String(volume)],
  });
}
