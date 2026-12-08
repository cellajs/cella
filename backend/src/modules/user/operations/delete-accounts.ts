import type { DbContext } from '#/core/context';
import type { ActorId } from '#/db/utils/ids';
import { clearActorActivity, deleteDanglingActors } from '#/modules/actors/actors-queries';
import { closeSessions } from '#/modules/auth/core';
import { deleteProviderRowsByUsers } from '#/modules/oauth-server/oauth-server-queries';
import { findOrganizationsHeldOnlyBy } from '#/modules/organization/organization-queries';
import { applyTenantStatusChange } from '#/modules/tenants/operations/apply-tenant-status-change';
import { markTenantDeleted } from '#/modules/tenants/operations/mark-tenant-deleted';
import { deleteUsersByIds } from '#/modules/user/user-queries';
import { log } from '#/utils/logger';

interface DeleteAccountsOpts {
  userIds: string[];
  /** Who deletes them: the account's owner, a system admin, or null for the removal sweep. */
  by: ActorId | null;
  /** Also delete the actor rows, for accounts that credit nothing any more. */
  dropActors?: boolean;
}

/** Marks deleted the tenant of each organization no one would be left to manage, like an organization delete. */
async function deleteOrganizationsHeldOnlyBy(ctx: DbContext, { userIds, by }: { userIds: string[]; by: ActorId }) {
  const organizations = await findOrganizationsHeldOnlyBy(ctx, { userIds });
  for (const { tenantId } of organizations) await markTenantDeleted(ctx, { tenantId, by });
  return organizations;
}

/**
 * Deletes the users with their authorization server rows and sessions and, when `by` is set, each organization only
 * they could manage. The commit fails (`last_admin`) for an organization left without an admin while another member
 * could become one.
 */
export async function deleteAccounts(ctx: DbContext, { userIds, by, dropActors = false }: DeleteAccountsOpts): Promise<void> {
  const deleted = await ctx.var.db.transaction(async (tx) => {
    const txCtx = { var: { db: tx } };
    const organizations = by ? await deleteOrganizationsHeldOnlyBy(txCtx, { userIds, by }) : [];
    if (dropActors) {
      // The user rows cascade from their actor rows.
      await deleteDanglingActors(txCtx, { ids: userIds });
    } else {
      await deleteUsersByIds(txCtx, { ids: userIds });
      await clearActorActivity(txCtx, { ids: userIds });
    }
    await deleteProviderRowsByUsers(txCtx, { userIds });
    return organizations;
  });

  for (const { tenantId } of deleted) await applyTenantStatusChange(ctx, tenantId);
  if (deleted.length > 0) log.info('Organizations deleted with their last accounts', { ids: deleted.map(({ id }) => id) });

  // The delete took the session rows along: the cache drop and the stream close follow its commit.
  for (const userId of userIds) closeSessions(userId, 'all', 'user_deleted');
}
