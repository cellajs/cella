// review:unreviewed

import type { z } from '@hono/zod-openapi';
import { and, count, eq, isNull } from 'drizzle-orm';
import { appConfig, checkAccessPerRow, isSwitchOn, rowToCheckFrom } from 'shared';
import { isSystemUploadTemplate, systemUploadPrefix, uploadStorage } from 'shared/upload-visibility';
import { AppError } from '#/core/app-error';
import type { UserContext } from '#/core/context';
import { tenantRead } from '#/db/tenant-transaction';
import { env } from '#/env';
import { signedUploadParams } from '#/lib/transloadit';
import { attachmentsTable } from '#/modules/attachment/attachment-db';
import { requireStepUp } from '#/modules/auth/core';
import { scheduleUnusedUploads } from '#/modules/entities/operations/delete-unused-uploads';
import type { uploadTokenQuerySchema } from '#/modules/me/me-schema';
import { loadTenant } from '#/modules/tenants/load-tenant';
import { accessFrom } from '#/permissions/access';

/**
 * The system role counts only after a factor step-up, because the token signs a write on a `GET`.
 * @throws AppError 403 `step_up_required` for a system admin without a factor step-up.
 */
const systemUploadSub = async (ctx: UserContext) => {
  if (!ctx.var.isSystemAdmin) throw new AppError(403, 'no_sysadmin', 'warn', { meta: { user: ctx.var.user.id } });
  await requireStepUp(ctx, 'factor');
  return `${systemUploadPrefix}/${ctx.var.user.id}`;
};

/** Only members upload under an organization; others get a 404, whether or not it exists. */
const organizationUploadSub = (ctx: UserContext, organizationId?: string) => {
  const isMember = ctx.var.actor.bindings.some((binding) => binding.organizationId === organizationId);
  if (organizationId && !isMember) throw new AppError(404, 'not_found', 'warn', { entityType: 'organization' });
  return [organizationId, ctx.var.user.id].filter((part) => typeof part === 'string').join('/');
};

/**
 * A private upload needs an organization: only an attachment row reads or sweeps private files.
 * @returns The organization the caller may upload to.
 */
const requireUploadAllowed = (ctx: UserContext, organizationId?: string): string => {
  if (!organizationId) {
    throw new AppError(400, 'invalid_request', 'warn', { entityType: 'attachment', meta: { reason: 'organization_required' } });
  }
  // With attachments switched off no row can name the files.
  if (!isSwitchOn({ product: 'attachment' })) throw new AppError(403, 'forbidden', 'warn', { entityType: 'attachment' });
  // A membership row holds the same channel ids as an attachment homed in its channel.
  const homes = ctx.var.memberships
    .filter((membership) => membership.organizationId === organizationId)
    // The files' rows come later: a new row counts as published, since a draft hides from all but its author.
    .map((membership) => rowToCheckFrom('attachment', membership, { fields: { publishedAt: true } }));
  const results = checkAccessPerRow(accessFrom(ctx), 'create', homes);
  if ([...results.values()].some(({ allowed }) => allowed)) return organizationId;
  throw new AppError(403, 'forbidden', 'warn', { entityType: 'attachment' });
};

/**
 * Files the tenant's attachment quota still allows in one upload; the row insert would reject them only after storage.
 * @throws AppError 403 `restrict_by_app` at the quota, with the cap in `meta.quota`.
 * @throws AppError 404 `not_found` for an organization removed since its memberships were read.
 */
const attachmentsLeft = async (ctx: UserContext, organizationId: string) => {
  const { maxFilesPerUpload } = appConfig.uploads;
  const tenant = await loadTenant(organizationId);
  if (!tenant) throw new AppError(404, 'not_found', 'warn', { entityType: 'organization' });
  const quota = tenant.restrictions.quotas.attachment;
  if (quota === 'unlimited') return maxFilesPerUpload;

  const held = await tenantRead(
    ctx,
    async (readCtx) => {
      const [row] = await readCtx.var.db
        .select({ total: count() })
        .from(attachmentsTable)
        .where(and(eq(attachmentsTable.organizationId, organizationId), isNull(attachmentsTable.deletedAt)));
      return row.total;
    },
    { organizationId },
  );
  if (held < quota) return Math.min(maxFilesPerUpload, quota - held);
  throw new AppError(403, 'restrict_by_app', 'warn', { entityType: 'attachment', meta: { resource: 'attachment', quota } });
};

/**
 * Signs an upload for its template's bucket; an avatar, banner or newsletter image is public by design.
 * An attachment of any file type, HTML and SVG included, is private.
 * @throws AppError 400 `invalid_request` for a private template without an organization.
 * @throws AppError 403 `forbidden` when the user may create no attachment in the organization.
 * @throws AppError 403 `no_sysadmin` for a system template when the user is no system admin.
 * @throws AppError 403 `restrict_by_app` at the tenant's attachment quota.
 * @throws AppError 403 `step_up_required` for a system upload without a factor step-up.
 * @throws AppError 404 `not_found` for an organization the user is no member of.
 */
export async function getUploadTokenOp(ctx: UserContext, { organizationId, templateId }: z.infer<typeof uploadTokenQuerySchema>) {
  const { publicBucket, bucketName } = uploadStorage(templateId);

  const isSystemUpload = isSystemUploadTemplate(templateId);
  const sub = isSystemUpload ? await systemUploadSub(ctx) : organizationUploadSub(ctx, organizationId);
  let maxFiles = appConfig.uploads.maxFilesPerUpload;
  if (!publicBucket) {
    maxFiles = await attachmentsLeft(ctx, requireUploadAllowed(ctx, organizationId));
  }

  const signed = signedUploadParams(templateId, sub, maxFiles);
  // No row holds a system upload: a sent newsletter does.
  if (signed && !isSystemUpload) await scheduleUnusedUploads({ bucketName, sub, organizationId: organizationId ?? null });
  return { sub, publicBucket, s3: !!env.S3_ACCESS_KEY_ID, params: signed?.params ?? null, signature: signed?.signature ?? null };
}
