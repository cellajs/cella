// review:unreviewed

import type { UserContext } from '#/core/context';
import { findOrganizationsLeftWithoutAdmin } from '#/modules/organization/organization-queries';
import { findSystemRoleHolders } from '#/modules/system/system-queries';
import { deleteAccounts } from '#/modules/user/operations/delete-accounts';
import { findExistingUserIds } from '#/modules/user/user-queries';
import { log } from '#/utils/logger';

/**
 * Deletes these users except the acting admin, other system admins and an organization's last admin; each id not
 * deleted comes back in `rejectedIds`. Targets that are together an organization's only admins are all rejected.
 */
export async function batchDeleteUsersOp(ctx: UserContext, ids: string[]) {
  const targets = await findExistingUserIds(ctx, { ids });
  const admins = targets.length ? await findSystemRoleHolders(ctx, { userIds: targets.map(({ id }) => id), role: 'admin' }) : [];
  const rejected = new Set([ctx.var.user.id, ...admins.map(({ userId }) => userId)]);

  const candidates = targets.map(({ id }) => id).filter((id) => !rejected.has(id));
  for (const { userId } of await findOrganizationsLeftWithoutAdmin(ctx, { userIds: candidates })) rejected.add(userId);

  const deletedIds = candidates.filter((id) => !rejected.has(id));
  const rejectedIds = ids.filter((id) => !deletedIds.includes(id));
  if (!deletedIds.length) return { results: [], rejectedIds };

  await deleteAccounts(ctx, { userIds: deletedIds });
  log.info('Users deleted', { count: deletedIds.length, ids: deletedIds });

  return { results: [], rejectedIds };
}
