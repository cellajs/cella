import type { DbContext } from '#/core/context';
import type { ActorId } from '#/db/utils/ids';
import { clearActorTimes, deleteActorsByIds } from '#/modules/actors/actors-queries';
import { closeSessions } from '#/modules/auth/core';
import { deleteProviderRowsByUsers } from '#/modules/oauth-server/oauth-server-queries';
import { findOrganizationsHeldOnlyBy } from '#/modules/organization/organization-queries';
import { applyTenantStatusChange } from '#/modules/tenants/operations/apply-tenant-status-change';
import { markTenantDeleted } from '#/modules/tenants/operations/mark-tenant-deleted';
import { deleteUsersByIds } from '#/modules/user/user-queries';
import { log } from '#/utils/logger';

/** Marks deleted the tenant of each organization no one would be left to manage, like an organization delete. */
async function deleteOrganizationsHeldOnlyBy(ctx: DbContext, { userIds, by }: { userIds: string[]; by: ActorId }) {
  const organizations = await findOrganizationsHeldOnlyBy(ctx, { userIds });
  for (const { tenantId } of organizations) await markTenantDeleted(ctx, { tenantId, by });
  return organizations;
}

/** The delete took the session rows along: the cache drop and the stream close follow its commit. */
const closeDeletedSessions = (userIds: string[]) => {
  for (const userId of userIds) closeSessions(userId, 'all', 'user_deleted');
};

/**
 * Deletes the users with their authorization server rows and sessions, and each organization only they could manage.
 * The commit fails (`last_admin`) for an organization left without an admin while another member could become one.
 */
export async function deleteAccounts(ctx: DbContext, { userIds, by }: { userIds: string[]; by: ActorId }): Promise<void> {
  const deleted = await ctx.var.db.transaction(async (tx) => {
    const txCtx = { var: { db: tx } };
    const organizations = await deleteOrganizationsHeldOnlyBy(txCtx, { userIds, by });
    await deleteUsersByIds(txCtx, { ids: userIds });
    await clearActorTimes(txCtx, { ids: userIds });
    await deleteProviderRowsByUsers(txCtx, { userIds });
    return organizations;
  });

  for (const { tenantId } of deleted) await applyTenantStatusChange(ctx, tenantId);
  if (deleted.length > 0) log.info('Organizations deleted with their last accounts', { ids: deleted.map(({ id }) => id) });
  closeDeletedSessions(userIds);
}

/** Deletes accounts that credit nothing any more, for the removal sweep: their actor rows go too, and no organization. */
export async function deleteOrphanedAccounts(ctx: DbContext, { userIds }: { userIds: string[] }): Promise<void> {
  await ctx.var.db.transaction(async (tx) => {
    const txCtx = { var: { db: tx } };
    // The user rows cascade from their actor rows.
    await deleteActorsByIds(txCtx, { ids: userIds });
    await deleteProviderRowsByUsers(txCtx, { userIds });
  });
  closeDeletedSessions(userIds);
}
