// review status:unreviewed

import type { DbContext } from '#/core/context';
import { AppError } from '#/core/error';
import { clearActorTimes, deleteActorsByIds } from '#/modules/actors/actors-queries';
import { closeSessions } from '#/modules/auth/core';
import { deleteProviderRowsByUsers } from '#/modules/oauth-server/oauth-server-queries';
import { findOrganizationsLeftWithoutAdmin } from '#/modules/organization/organization-queries';
import { deleteUsersByIds } from '#/modules/user/user-queries';

/**
 * Refuses to delete an organization's last admin: another member becomes admin, or the organization goes, first.
 * @throws AppError 409 `last_admin` with those organizations in `organizationIds` and `organizationNames`.
 */
async function requireOrganizationsKeepAdmin(ctx: DbContext, { userIds }: { userIds: string[] }) {
  const left = await findOrganizationsLeftWithoutAdmin(ctx, { userIds });
  if (left.length === 0) return;
  const organizations = [...new Map(left.map((organization) => [organization.id, organization])).values()];
  throw new AppError(409, 'last_admin', 'warn', {
    meta: { organizationIds: organizations.map(({ id }) => id), organizationNames: organizations.map(({ name }) => name) },
  });
}

/** The delete took the session rows along: the cache drop and the stream close follow its commit. */
const closeDeletedSessions = (userIds: string[]) => {
  for (const userId of userIds) closeSessions(userId, 'all', 'user_deleted');
};

/**
 * Deletes the users with their authorization server rows and sessions. No organization goes with them.
 * @throws AppError 409 `last_admin` before any write while a user is the last admin of an organization whose tenant is
 * not deleted; the database refuses a concurrent write that leaves one without an admin all the same.
 */
export async function deleteAccounts(ctx: DbContext, { userIds }: { userIds: string[] }): Promise<void> {
  await ctx.var.db.transaction(async (tx) => {
    const txCtx = { var: { db: tx } };
    await requireOrganizationsKeepAdmin(txCtx, { userIds });
    await deleteUsersByIds(txCtx, { ids: userIds });
    await clearActorTimes(txCtx, { ids: userIds });
    await deleteProviderRowsByUsers(txCtx, { userIds });
  });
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
