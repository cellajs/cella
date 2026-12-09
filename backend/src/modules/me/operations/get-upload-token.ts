import { and, count, eq, isNull } from 'drizzle-orm';
import type { UploadTemplateId } from 'shared';
import { checkAccessPerRow, isSwitchOn, rowToCheckFrom } from 'shared';
import { isSystemUploadTemplate, maxFilesPerUpload, systemUploadPrefix, uploadStorage } from 'shared/upload-visibility';
import type { UserContext } from '#/core/context';
import { AppError } from '#/core/error';
import { tenantRead } from '#/db/tenant-transaction';
import { env } from '#/env';
import { signedUploadParams } from '#/lib/transloadit';
import { attachmentsTable } from '#/modules/attachment/attachment-db';
import { requireStepUp } from '#/modules/auth/core';
import { loadTenant } from '#/modules/tenants/load-tenant';
import { accessFrom } from '#/permissions/access';

/**
 * Whether the system role counts: only after a factor step-up, because the token signs a write on a `GET`.
 * @throws AppError 403 `step_up_required` for a system admin without a factor step-up.
 */
const actsAsSystemAdmin = async (ctx: UserContext) => {
  if (!ctx.var.isSystemAdmin) return false;
  await requireStepUp(ctx, 'factor');
  return true;
};

const systemUploadSub = async (ctx: UserContext) => {
  if (!(await actsAsSystemAdmin(ctx))) throw new AppError(403, 'no_sysadmin', 'warn', { meta: { user: ctx.var.user.id } });
  return `${systemUploadPrefix}/${ctx.var.user.id}`;
};

/** Only members and the system role upload under an organization; others get a 404, whether or not it exists. */
const organizationUploadSub = async (ctx: UserContext, organizationId?: string) => {
  const isMember = ctx.var.actor.bindings.some((binding) => binding.organizationId === organizationId);
  const outsideOrganization = organizationId && !isMember && !(await actsAsSystemAdmin(ctx));
  if (outsideOrganization) throw new AppError(404, 'not_found', 'warn', { entityType: 'organization' });
  return [organizationId, ctx.var.user.id].filter((part): part is string => typeof part === 'string').join('/');
};

/** A private upload needs an organization: only an attachment row reads or sweeps private files. */
const requireUploadAllowed = async (ctx: UserContext, organizationId?: string) => {
  if (!organizationId) {
    throw new AppError(400, 'invalid_request', 'warn', { entityType: 'attachment', meta: { reason: 'organization_required' } });
  }
  // With attachments switched off no row can name the files.
  if (!isSwitchOn({ product: 'attachment' })) throw new AppError(403, 'forbidden', 'warn', { entityType: 'attachment' });
  // A membership row holds the same channel ids as an attachment homed in its channel.
  const homes = ctx.var.memberships
    .filter((membership) => membership.organizationId === organizationId)
    .map((membership) => rowToCheckFrom('attachment', membership));
  const results = checkAccessPerRow(accessFrom(ctx), 'create', homes);
  if ([...results.values()].some(({ allowed }) => allowed) || (await actsAsSystemAdmin(ctx))) return;
  throw new AppError(403, 'forbidden', 'warn', { entityType: 'attachment' });
};

/**
 * Files the tenant's attachment quota still allows in one upload; the row insert would refuse them only after storage.
 * @throws AppError 403 `restrict_by_app` at the quota, with the cap in `meta.quota`.
 */
const attachmentsLeft = async (ctx: UserContext, organizationId?: string) => {
  const tenantId = ctx.var.memberships.find((membership) => membership.organizationId === organizationId)?.tenantId;
  const tenant = tenantId ? await loadTenant(tenantId) : undefined;
  if (!tenant) return maxFilesPerUpload;
  const quota = tenant.restrictions.quotas.attachment;
  if (quota === 'unlimited') return maxFilesPerUpload;

  const held = await tenantRead(
    ctx,
    async (readCtx) => {
      const [row] = await readCtx.var.db
        .select({ total: count() })
        .from(attachmentsTable)
        .where(and(eq(attachmentsTable.tenantId, tenant.id), isNull(attachmentsTable.deletedAt)));
      return row.total;
    },
    { organizationId },
  );
  // The row insert binds no system admin to the quota either.
  if (held < quota) return Math.min(maxFilesPerUpload, quota - held);
  if (await actsAsSystemAdmin(ctx)) return maxFilesPerUpload;
  throw new AppError(403, 'restrict_by_app', 'warn', { entityType: 'attachment', meta: { resource: 'attachment', quota } });
};

/**
 * Signs an upload for its template's bucket; an avatar, banner or newsletter image is public by design.
 * An attachment of any file type, HTML and SVG included, is private.
 * @throws AppError 400 `invalid_request` for a private template without an organization.
 * @throws AppError 403 `forbidden` when the user may create no attachment in the organization.
 * @throws AppError 403 `restrict_by_app` at the tenant's attachment quota.
 * @throws AppError 403 `step_up_required` where only the system role reaches and the session has no factor step-up.
 * @throws AppError 404 `not_found` for an organization the user is no member of.
 */
export async function getUploadTokenOp(ctx: UserContext, { organizationId, templateId }: { organizationId?: string; templateId: UploadTemplateId }) {
  const { publicBucket } = uploadStorage(templateId);

  const sub = isSystemUploadTemplate(templateId) ? await systemUploadSub(ctx) : await organizationUploadSub(ctx, organizationId);
  let maxFiles = maxFilesPerUpload;
  if (!publicBucket) {
    await requireUploadAllowed(ctx, organizationId);
    maxFiles = await attachmentsLeft(ctx, organizationId);
  }

  const signed = signedUploadParams(templateId, sub, maxFiles);
  return { sub, publicBucket, s3: !!env.S3_ACCESS_KEY_ID, params: signed?.params ?? null, signature: signed?.signature ?? null };
}
