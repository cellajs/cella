// review status:unreviewed

import type { UserContext } from '#/core/context';
import { AppError } from '#/core/error';
import { findMemberUser, findMfaRequired } from '#/modules/user/user-queries';
import { administeredOrganizationIds } from '#/permissions/administered-organizations';
import { peopleVisibleTo } from '#/permissions/visible-people';
import type { IncludeOption } from '#/schemas';

/**
 * A user the caller sees: themselves, anyone for a system admin, else a user whose membership the caller may read.
 * @throws AppError 403 `forbidden` for a user the caller does not see, missing and unseen alike.
 */
export async function getUserOp(ctx: UserContext, identifier: string, opts: { bySlug?: boolean; include?: IncludeOption[] } = {}) {
  const { user: requestingUser, isSystemAdmin, memberships } = ctx.var;
  const { bySlug, include } = opts;

  const targetUser = await findMemberUser(ctx, { identifier, bySlug, visibleTo: peopleVisibleTo(ctx) });

  // One answer for a missing user and an unseen one: it never tells whether a user exists.
  if (!targetUser) throw new AppError(403, 'forbidden', 'warn', { entityType: 'user' });

  if (!include?.includes('mfa')) return targetUser;

  // `mfaRequired` goes only to the user, system admins and admins of an organization the user is a member of.
  // Shown to anyone who sees the user, it would list the accounts without a second factor.
  const myOrgIds = [...new Set(memberships.map((membership) => membership.organizationId))];
  const isSelf = targetUser.id === requestingUser.id;
  const memberOfAny = isSelf || isSystemAdmin ? 'any' : administeredOrganizationIds(ctx, myOrgIds);
  if (memberOfAny !== 'any' && memberOfAny.length === 0) return targetUser;

  const mfaRequired = await findMfaRequired(ctx, { userId: targetUser.id, memberOfAny });
  return mfaRequired === undefined ? targetUser : { ...targetUser, mfaRequired };
}
