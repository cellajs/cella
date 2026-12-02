import type { z } from '@hono/zod-openapi';
import { appConfig, buildSubjectFromEntity } from 'shared';
import { liveBundlesPerCreator } from 'shared/bundle/limits';
import type { OrgContext } from '#/core/context';
import { AppError } from '#/core/error';
import { buildStx } from '#/core/stx';
import { tenantContext } from '#/db/tenant-context';
import { dispatchMutation } from '#/lib/mutation-bus';
import { recordSecurityEvent } from '#/modules/activities/record-security-event';
import { withActorRef } from '#/modules/actors/actor-refs';
import { type BundleVolumeState, bundlesTable, type InsertBundleModel } from '#/modules/bundle/bundle-db';
import { countLiveBundlesOf, insertBundle, withoutAssemblies } from '#/modules/bundle/bundle-queries';
import { bundleContract, type bundleCreateBodyStxSchema } from '#/modules/bundle/bundle-schema';
import { assertBundlesAvailable } from '#/modules/bundle/helpers/bundle-refusals';
import { insertWithinTenantQuota, lockTenantQuota } from '#/modules/tenants/quota-lock';
import { canCreateEntity } from '#/permissions/can-create';
import { getValidChannel } from '#/permissions/get-valid-channel';
import { resolvePlacement } from '#/permissions/product-placement';
import { checkIdempotency } from '#/utils/idempotency';
import { getIsoDate } from '#/utils/iso-date';
import { log } from '#/utils/logger';

type CreateBundleInput = z.infer<typeof bundleCreateBodyStxSchema>;

const pendingVolume: BundleVolumeState = { state: 'pending', fileCount: 0, textCount: 0, filesMissing: 0, bytes: 0, failure: null, startedAt: null };

/**
 * Creates a bundle as a draft of `volumeCount` pending volumes, within the tenant's quota and the creator's own cap. Its
 * scope must be the organization or one of its channels the caller reads. A create sent again answers with the row its
 * first attempt wrote.
 * @returns The bundle, and `created` when this request inserted it.
 * @throws AppError 404 for a scope the caller does not read or outside the organization; 503 `bundle_unavailable` on a
 * server that cannot pack or store a bundle; 403 `restrict_by_app` past the tenant's quota, `bundle_limit_reached` past
 * `liveBundlesPerCreator`; 409 `resource_already_exists` when the id names a row that is not the caller's live bundle.
 */
export async function createBundleOp(ctx: OrgContext, rawInput: CreateBundleInput) {
  const { stx, volumeCount, ...input } = bundleContract.normalizeCreateItem(rawInput);
  const { organization } = ctx.var;

  const [replayed] = await checkIdempotency(ctx, bundlesTable, [input.id]);
  if (replayed) return { bundle: await withActorRef(ctx, withoutAssemblies(replayed)), created: false };

  assertBundlesAvailable();
  const { scope } = input;
  if (scope.entityType === 'organization' && scope.id !== organization.id)
    throw new AppError(404, 'not_found', 'warn', { entityType: 'organization' });
  await getValidChannel(ctx, scope.id, scope.entityType, 'read');

  const [inserted] = await tenantContext(ctx, async (txCtx) => {
    // The tenant's quota lock, which the insert takes again: two creates of one person count after each other
    await lockTenantQuota(txCtx, { tenantId: organization.tenantId, key: 'bundle' });
    if ((await countLiveBundlesOf(txCtx, ctx.var.actor.id)) >= liveBundlesPerCreator) {
      throw new AppError(403, 'bundle_limit_reached', 'warn', { entityType: 'bundle', meta: { quota: liveBundlesPerCreator } });
    }
    const placeCtx: OrgContext = { var: { ...ctx.var, db: txCtx.var.db } };
    const { columns: placement } = await resolvePlacement(placeCtx, 'bundle', {});
    const bundle = {
      ...input,
      volumes: Array.from({ length: volumeCount }, () => ({ ...pendingVolume })),
      bucketName: appConfig.s3.privateBucketName,
      ...placement,
      tenantId: organization.tenantId,
      organizationId: organization.id,
      createdAt: getIsoDate(),
      createdBy: ctx.var.actor.id,
      stx: buildStx(stx),
    } satisfies InsertBundleModel;
    canCreateEntity(ctx, buildSubjectFromEntity('bundle', bundle));

    const rows = await insertWithinTenantQuota(txCtx, 'bundle', () => insertBundle(txCtx, bundle));
    await dispatchMutation(txCtx, 'bundle.created', { after: rows });
    return rows;
  });

  if (!inserted) {
    // An attempt running at the same time committed it first; any other row with this id is not the caller's to answer with.
    const [committed] = await checkIdempotency(ctx, bundlesTable, [input.id]);
    if (committed) return { bundle: await withActorRef(ctx, withoutAssemblies(committed)), created: false };
    throw new AppError(409, 'resource_already_exists', 'warn', { entityType: 'bundle' });
  }

  log.info('Bundle created', { id: inserted.id, volumeCount });
  await recordSecurityEvent('bundle.requested', {
    outcome: 'success',
    subject: { entityType: 'bundle', id: inserted.id },
    tenantId: inserted.tenantId,
    organizationId: inserted.organizationId,
    details: {
      scopeType: input.scope.entityType,
      scopeId: input.scope.id,
      volumeCount,
      fileCount: input.fileCount,
      totalBytes: input.totalBytes,
    },
  });

  return { bundle: await withActorRef(ctx, withoutAssemblies(inserted)), created: true };
}
