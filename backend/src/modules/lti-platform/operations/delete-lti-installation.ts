// review:unreviewed

import { AppError } from '#/core/app-error';
import type { OrgContext, UserContext } from '#/core/context';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { deleteOrganizationLtiRegistration, lockLtiInstallation } from '#/modules/lti-platform/lti-platform-queries';
import { getManagedServiceAccount } from '#/modules/service-accounts/operations/get-managed-service-account';
import { log } from '#/utils/logger';

/**
 * Deletes an LTI installation in any state (including rejecting pending ones) along with its service account and tabs.
 * @throws AppError 404 when the installation does not exist in the organization.
 */
export async function deleteLtiInstallationOp(ctx: UserContext & OrgContext, id: string) {
  const { organizationId } = ctx.var;
  await getManagedServiceAccount(ctx, id);

  const deleted = await ctx.var.db.transaction(async (tx) => {
    const txCtx = { var: { db: tx } };
    const found = await lockLtiInstallation(txCtx, { id, organizationId });
    if (!found) throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'ltiInstallation' } });
    await deleteOrganizationLtiRegistration(txCtx, { id: found.client.id, organizationId });
    return found;
  });
  invalidateCache.serviceAccount(deleted.account);

  log.info('LTI installation deleted', { installationId: id, organizationId, clientId: deleted.client.id, status: deleted.account.status });
}
