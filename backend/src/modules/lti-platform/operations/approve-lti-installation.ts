// review:unreviewed

import { AppError } from '#/core/app-error';
import type { DbContext, OrgContext, UserContext } from '#/core/context';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { approveLtiInstallation, lockLtiInstallation } from '#/modules/lti-platform/lti-platform-queries';
import { toLtiInstallations } from '#/modules/lti-platform/operations/list-lti-installations';
import { getManagedServiceAccount } from '#/modules/service-accounts/operations/get-managed-service-account';
import { countActiveServiceAccounts } from '#/modules/service-accounts/service-accounts-queries';
import { lockTenantQuota } from '#/modules/tenants/quota-lock';
import { requireTenantQuota } from '#/modules/tenants/tenant-restrictions';
import { log } from '#/utils/logger';

/**
 * Approves a pending LTI installation with empty initial grants, checking tenant service-account quota.
 * @throws AppError 403 (quota exceeded), 404 (not found), or 409 (not pending).
 */
export async function approveLtiInstallationOp(ctx: UserContext & OrgContext, id: string) {
  const { organizationId } = ctx.var;
  await getManagedServiceAccount(ctx, id);

  const approved = await ctx.var.db.transaction(async (tx) => {
    const txCtx = { var: { db: tx } };
    const found = await lockPendingInstallation(txCtx, { id, organizationId });
    // Locked before the count: approvals of two installations in one organization count one after the other.
    await lockTenantQuota(txCtx, { organizationId, key: 'serviceAccount' });
    requireTenantQuota(ctx, 'serviceAccount', await countActiveServiceAccounts(txCtx, { organizationId }));

    const { stamps, decision } = await approveLtiInstallation(txCtx, { id, organizationId, by: ctx.var.actor.id });
    return { ...found, account: { ...found.account, status: 'active' as const, ...stamps }, installation: { ...found.installation, ...decision } };
  });
  invalidateCache.serviceAccount(approved.account);

  log.info('LTI installation approved', { installationId: id, organizationId });
  const [response] = await toLtiInstallations(ctx, [approved]);
  return response;
}

/** Locks a pending LTI installation; throws 404 if missing or 409 if already decided. */
async function lockPendingInstallation(txCtx: DbContext, { id, organizationId }: { id: string; organizationId: string }) {
  const found = await lockLtiInstallation(txCtx, { id, organizationId });
  if (!found) throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'ltiInstallation' } });
  if (found.account.status !== 'pending') throw new AppError(409, 'lti_installation_not_pending', 'warn', { meta: { installationId: id } });
  return found;
}
