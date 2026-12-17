// review:unreviewed

import type { z } from '@hono/zod-openapi';
import { appConfig } from 'shared';
import type { OrgContext } from '#/core/context';
import { AppError } from '#/core/error';
import { buildStx } from '#/core/stx';
import { tenantWrite } from '#/db/tenant-transaction';
import { servedRow } from '#/db/utils/served-columns';
import { dispatchMutation } from '#/lib/mutation-bus';
import { recordSecurityEvent } from '#/modules/activities/record-security-event';
import { withActorRef } from '#/modules/actors/actor-refs';
import { bundlesTable, type InsertBundleModel, pendingVolume } from '#/modules/bundle/bundle-db';
import { countActiveBundlesOf, insertBundle } from '#/modules/bundle/bundle-queries';
import { type BundleResponse, bundleContract, type bundleCreateBodyStxSchema } from '#/modules/bundle/bundle-schema';
import { requireBundlesAvailable } from '#/modules/bundle/helpers/bundle-refusals';
import { insertWithinTenantQuota, lockTenantQuota } from '#/modules/tenants/quota-lock';
import { getValidChannel } from '#/permissions/get-valid-channel';
import { resolveRowHome } from '#/permissions/product-home';
import { findReplayedRows } from '#/utils/idempotency';
import { getIsoDate } from '#/utils/iso-date';
import { log } from '#/utils/logger';

/** Active bundles one person holds at once: the tenant's quota is shared, and one person must not fill it. */
export const activeBundlesPerCreator = 10;

/**
 * Creates a bundle of `volumeCount` pending volumes.
 * @returns The bundle, and `created` when this request inserted it.
 * @throws AppError 404 for a channel the caller does not read or outside the organization.
 * @throws AppError 503 `bundle_unavailable` on a server that cannot pack or store a bundle.
 * @throws AppError 403 `restrict_by_app` past the tenant's quota, `bundle_limit_reached` past `activeBundlesPerCreator`.
 * @throws AppError 409 `resource_already_exists` when the id names a row that is not the caller's active bundle.
 */
export async function createBundleOp(
  ctx: OrgContext,
  rawInput: z.infer<typeof bundleCreateBodyStxSchema>,
): Promise<{ bundle: BundleResponse; created: boolean }> {
  const [{ stx, volumeCount, ...input }] = await bundleContract.normalizeCreateItems(ctx, [rawInput]);
  const { organization } = ctx.var;

  const [replayed] = await findReplayedRows(ctx, bundlesTable, [input.id]);
  if (replayed) return { bundle: await withActorRef(ctx, servedRow(bundlesTable, replayed)), created: false };

  requireBundlesAvailable();
  const { channel } = input;
  const { entity: channelRow } = await getValidChannel(ctx, channel.id, channel.entityType, 'read');

  const [inserted] = await tenantWrite(ctx, async (txCtx) => {
    const values = {
      ...input,
      channel: { ...channel, name: channelRow.name },
      volumes: Array.from({ length: volumeCount }, () => ({ ...pendingVolume })),
      bucketName: appConfig.s3.privateBucketName,
      tenantId: organization.tenantId,
      organizationId: organization.id,
      createdAt: getIsoDate(),
      createdBy: ctx.var.actor.id,
      stx: buildStx(stx),
    };
    const { columns: homeColumns } = await resolveRowHome(txCtx, 'bundle', {}, values);
    // Locked before the count: two creates by one person count one after the other.
    await lockTenantQuota(txCtx, { tenantId: organization.tenantId, key: 'bundle' });
    if ((await countActiveBundlesOf(txCtx, ctx.var.actor.id)) >= activeBundlesPerCreator) {
      throw new AppError(403, 'bundle_limit_reached', 'warn', { entityType: 'bundle', meta: { quota: activeBundlesPerCreator } });
    }
    const bundle = { ...values, ...homeColumns } satisfies InsertBundleModel;

    const rows = await insertWithinTenantQuota(txCtx, 'bundle', () => insertBundle(txCtx, bundle));
    await dispatchMutation(txCtx, 'bundle.created', { after: rows });
    return rows;
  });

  if (!inserted) {
    // A concurrent attempt committed it first, or the id names a row that is not the caller's to answer with.
    const [committed] = await findReplayedRows(ctx, bundlesTable, [input.id]);
    if (committed) return { bundle: await withActorRef(ctx, servedRow(bundlesTable, committed)), created: false };
    throw new AppError(409, 'resource_already_exists', 'warn', { entityType: 'bundle' });
  }

  log.info('Bundle created', { id: inserted.id, volumeCount });
  await recordSecurityEvent('bundle.requested', {
    outcome: 'success',
    subject: { entityType: 'bundle', id: inserted.id },
    tenantId: inserted.tenantId,
    organizationId: inserted.organizationId,
    details: {
      channelType: input.channel.entityType,
      channelId: input.channel.id,
      volumeCount,
      fileCount: input.fileCount,
      totalBytes: input.totalBytes,
    },
  });

  return { bundle: await withActorRef(ctx, servedRow(bundlesTable, inserted)), created: true };
}
