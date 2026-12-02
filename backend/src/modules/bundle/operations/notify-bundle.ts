import type { z } from '@hono/zod-openapi';
import { safeEqual } from 'shared/utils/safe-equal';
import { AppError } from '#/core/error';
import { tenantReadById } from '#/db/tenant-context';
import { assemblyOutcome, parseAssemblyStatus, verifyCallbackSignature } from '#/lib/transloadit';
import { findBundleStorage } from '#/modules/bundle/bundle-queries';
import type { bundleNotifyFormSchema, bundleNotifyQuerySchema } from '#/modules/bundle/bundle-schema';
import { settleBundleVolume } from '#/modules/bundle/operations/settle-bundle-volume';
import type { tenantOrgParamSchema } from '#/schemas';
import { hashToken } from '#/utils/hash-token';

type NotifyInput = z.infer<typeof tenantOrgParamSchema> & z.infer<typeof bundleNotifyQuerySchema> & z.infer<typeof bundleNotifyFormSchema>;

const refused = (reason: 'signature' | 'token' | 'assembly') => new AppError(401, 'unauthorized', 'warn', { entityType: 'bundle', meta: { reason } });

/**
 * Settles a volume from the packer's callback. A deleted bundle, whose tombstone keeps the token, and a volume settled
 * before change nothing and answer as done: Transloadit retries a refused callback.
 * @throws AppError 401 `unauthorized` for a signature, a token or an Assembly id that does not match, and for a bundle
 * that is not there at all; 400 `invalid_request` for a field that is no Assembly status.
 */
export async function notifyBundleOp({ tenantId, organizationId, bundleId, volume, token, transloadit, signature }: NotifyInput) {
  if (!verifyCallbackSignature(transloadit, signature)) throw refused('signature');

  const row = await tenantReadById(tenantId, (tx) => findBundleStorage({ var: { db: tx } }, { id: bundleId, organizationId }), {
    includeDeleted: true,
  });
  const assembly = row?.assemblies[String(volume)];
  if (!row || !assembly || !safeEqual(assembly.tokenHash, hashToken(token))) throw refused('token');

  const status = parseAssemblyStatus(transloadit);
  if (!status) throw new AppError(400, 'invalid_request', 'warn', { entityType: 'bundle', meta: { reason: 'status' } });
  if (status.assembly_id !== assembly.assemblyId) throw refused('assembly');
  if (row.deletedAt) return;

  await settleBundleVolume({ tenantId, organizationId, bundleId, volume }, assemblyOutcome(status));
}
