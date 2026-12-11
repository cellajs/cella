// review status:unreviewed

import type { UserContext } from '#/core/context';
import { findOrganizationsLeftWithoutAdmin } from '#/modules/organization/organization-queries';
import { findSystemRoleHolders } from '#/modules/system/system-queries';
import { deleteAccounts } from '#/modules/user/operations/delete-accounts';
import { findExistingUserIds } from '#/modules/user/user-queries';
import { log } from '#/utils/logger';

/**
 * Deletes these users except the acting admin, other system admins and an organization's last admin; each id not
 * deleted comes back in `refusedIds`. Targets that are together an organization's only admins are all refused.
 */
export async function deleteUsersOp(ctx: UserContext, ids: string[]) {
  const targets = await findExistingUserIds(ctx, { ids });
  const admins = targets.length ? await findSystemRoleHolders(ctx, { userIds: targets.map(({ id }) => id), role: 'admin' }) : [];
  const refused = new Set([ctx.var.user.id, ...admins.map(({ userId }) => userId)]);

  const candidates = targets.map(({ id }) => id).filter((id) => !refused.has(id));
  for (const { userId } of await findOrganizationsLeftWithoutAdmin(ctx, { userIds: candidates })) refused.add(userId);

  const deletedIds = candidates.filter((id) => !refused.has(id));
  const refusedIds = ids.filter((id) => !deletedIds.includes(id));
  if (!deletedIds.length) return { results: [], refusedIds };

  await deleteAccounts(ctx, { userIds: deletedIds });
  log.info('Users deleted', { count: deletedIds.length, ids: deletedIds });

  return { results: [], refusedIds };
}
