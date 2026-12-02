import { timingSafeEqual } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { AppError } from '#/core/error';
import { tenantReadById } from '#/db/tenant-context';
import { type AssemblyStatus, assemblyOutcome, parseAssemblyStatus, verifyNotificationSignature } from '#/lib/transloadit';
import { bundlesTable } from '#/modules/bundle/bundle-db';
import { settleBundleVolume } from '#/modules/bundle/operations/settle-bundle-volume';
import { hashToken } from '#/utils/hash-token';

interface NotifyInput {
  tenantId: string;
  organizationId: string;
  bundleId: string;
  volume: number;
  token: string;
  /** The `transloadit` form field as sent: the signature covers these exact characters. */
  transloadit: string;
  signature: string;
}

const refused = (reason: 'signature' | 'token' | 'assembly') => new AppError(401, 'unauthorized', 'warn', { entityType: 'bundle', meta: { reason } });

const sameHash = (a: string, b: string) => {
  const left = Buffer.from(a, 'hex');
  const right = Buffer.from(b, 'hex');
  return left.length === right.length && left.length > 0 && timingSafeEqual(left, right);
};

/**
 * Settles a volume from Transloadit's notification, which carries no session. It must hold Transloadit's signature over
 * the exact `transloadit` field, the token the volume's Assembly was created with, and that Assembly's id: a valid post
 * for another volume or another bundle is refused. A deleted bundle, whose tombstone keeps the token, and a volume
 * settled before change nothing and answer as done: Transloadit retries a refused notification.
 * @throws AppError 401 `unauthorized` for a signature, a token or an Assembly id that does not match, and for a bundle
 * that is not there at all; 400 `invalid_request` for a field that is no Assembly status.
 */
export async function notifyBundleOp({ tenantId, organizationId, bundleId, volume, token, transloadit, signature }: NotifyInput) {
  if (!verifyNotificationSignature(transloadit, signature)) throw refused('signature');

  const [row] = await tenantReadById(
    tenantId,
    (tx) =>
      tx
        .select({ assemblies: bundlesTable.assemblies, deletedAt: bundlesTable.deletedAt })
        .from(bundlesTable)
        .where(and(eq(bundlesTable.id, bundleId), eq(bundlesTable.organizationId, organizationId))),
    { includeDeleted: true },
  );
  const assembly = row?.assemblies[String(volume)];
  if (!assembly || !sameHash(assembly.tokenHash, hashToken(token))) throw refused('token');

  let status: AssemblyStatus;
  try {
    status = parseAssemblyStatus(JSON.parse(transloadit));
  } catch {
    throw new AppError(400, 'invalid_request', 'warn', { entityType: 'bundle', meta: { reason: 'status' } });
  }
  if (status.assembly_id !== assembly.assemblyId) throw refused('assembly');
  if (row.deletedAt) return;

  await settleBundleVolume({ tenantId, organizationId, bundleId, volume }, assemblyOutcome(status));
}
