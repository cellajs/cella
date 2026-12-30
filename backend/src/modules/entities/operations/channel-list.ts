// review:unreviewed

import type { ChannelEntityType, EntityRole } from 'shared';
import { AppError } from '#/core/app-error';
import type { UserContext } from '#/core/context';
import { type ChannelListNarrowing, hiddenChannelIds, ownChannelIds } from '#/modules/entities/channel-list-queries';
import { findOrganizationIdsWhereSeen } from '#/modules/memberships/memberships-queries';
import { accessFrom } from '#/permissions/access';
import { peopleReaderOf } from '#/permissions/readable-people';

interface ChannelListInput {
  memberUserId?: string;
  role?: EntityRole;
  excludeHidden?: boolean;
  /** `'organization'` lists all readable rows in `organizationId`; omitted when listing organizations. */
  scope?: 'memberships' | 'organization';
  organizationId?: string;
}

/**
 * Resolves the channel list narrowing scope from query inputs: caller's memberships, another user's visible memberships, or all readable rows in one organization.
 * @throws AppError 400 (`organization_scope`) when `scope: 'organization'` lacks `organizationId` or combines with `memberUserId`/`role`.
 * @throws AppError 403 when `role`/`excludeHidden` filters another user's list, or when `memberUserId` is unseen/missing
 * to a caller who does not see every account.
 */
export async function resolveChannelListFilters(
  ctx: UserContext,
  channelType: ChannelEntityType,
  { memberUserId, role, excludeHidden, scope, organizationId }: ChannelListInput,
): Promise<ChannelListNarrowing> {
  if (scope === 'organization') {
    // Reject incompatible membership filters under organization scope.
    if (!organizationId || memberUserId || role) {
      throw new AppError(400, 'invalid_request', 'warn', { entityType: channelType, meta: { reason: 'organization_scope' } });
    }
    return { readsAs: 'organization', hiddenChannelIds: excludeHidden ? hiddenChannelIds(ctx, channelType) : undefined };
  }

  if (memberUserId && memberUserId !== ctx.var.user.id) {
    // Reject role/hidden filters on another user's memberships.
    if (role || excludeHidden) {
      throw new AppError(403, 'forbidden', 'warn', { entityType: channelType, meta: { reason: 'other_user_membership' } });
    }
    const whereCallerSeesUser = await findOrganizationIdsWhereSeen(ctx, { userId: memberUserId, access: accessFrom(ctx) });
    // One 403 for a missing and an unseen user hides whether a user exists. A caller who sees every account gets an empty list.
    if (whereCallerSeesUser.length === 0 && peopleReaderOf(ctx) !== 'everyone') {
      throw new AppError(403, 'forbidden', 'warn', { entityType: 'user' });
    }
    return { readsAs: 'member', memberUserId, organizationIds: whereCallerSeesUser };
  }

  return { readsAs: 'own', channelIds: ownChannelIds(ctx, channelType, { role, excludeHidden }) };
}
