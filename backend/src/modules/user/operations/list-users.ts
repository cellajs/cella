// review:unreviewed

import type { z } from '@hono/zod-openapi';
import { AppError } from '#/core/app-error';
import type { UserContext } from '#/core/context';
import { findUsersPage } from '#/modules/user/user-queries';
import type { userListQuerySchema } from '#/modules/user/user-schema';
import { accessFrom } from '#/permissions/access';
import { peopleReaderOf } from '#/permissions/readable-people';
import type { PageSlice } from '#/utils/list-page';

/**
 * The caller and the users whose membership rows the caller may read; for a system admin, every proven account, and
 * the anonymous ones too with `includeAnonymous`. Only a system admin gets each user's system `role`, name parts and `sharesOrganization`.
 * @throws AppError 403 `forbidden` (`meta.reason: 'system_role'`) for anyone else filtering or sorting by role, or
 * asking for anonymous accounts.
 */
export async function listUsersOp(ctx: UserContext, input: z.infer<typeof userListQuerySchema>, { offset, limit }: PageSlice) {
  const { isSystemAdmin } = ctx.var;
  const { q, orderBy, role, includeAnonymous, sharedFirst } = input;
  const { field, direction } = orderBy;

  // The system role is for system admins to see: a filter or sort on it would list the admins to anyone else.
  if (!isSystemAdmin && (role || field === 'role' || includeAnonymous)) {
    throw new AppError(403, 'forbidden', 'warn', { entityType: 'user', meta: { reason: 'system_role' } });
  }

  const provenOnly = isSystemAdmin && !includeAnonymous;
  const reader = peopleReaderOf(ctx);
  // A system admin lists every account but reads organizations as a member: the flag marks profiles that list none.
  const sharing = isSystemAdmin ? { member: { access: accessFrom(ctx), userId: ctx.var.user.id }, first: sharedFirst } : undefined;
  const { items, total } = await findUsersPage(ctx, { q, role, reader, sharing, provenOnly, field, direction, limit, offset });
  return {
    items: isSystemAdmin ? items : items.map(({ role: _role, sharesOrganization: _shares, givenName: _given, familyName: _family, ...user }) => user),
    total,
  };
}
