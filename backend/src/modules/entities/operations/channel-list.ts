// review:unreviewed

import { type ChannelEntityType, type ChannelTypeBelowOrganization, type EntityRole, hierarchy } from 'shared';
import type { ToolsConfig } from 'shared/tools-config';
import { AppError } from '#/core/app-error';
import type { UserContext } from '#/core/context';
import { type ChannelListNarrowing, hiddenChannelIds, ownChannelIds } from '#/modules/entities/channel-list-queries';
import { findChannelCounts } from '#/modules/entities/entities-queries';
import type { ReadableChannelCounts } from '#/modules/entities/helpers/channel-counts';
import { getInheritedToolsConfigs } from '#/modules/entities/inherited-tools-config';
import { type MembershipBase, toMembershipBase } from '#/modules/memberships/helpers/select';
import { findMemberPreviewsByChannels, findOrganizationIdsWhereSeen } from '#/modules/memberships/memberships-queries';
import { accessFrom } from '#/permissions/access';
import type { ChannelRow } from '#/permissions/read-grants';
import { peopleReaderOf, readsPeople } from '#/permissions/readable-people';
import type { UserMinimalBase } from '#/schemas/minimal-base';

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
export const resolveChannelListFilters = async (
  ctx: UserContext,
  channelType: ChannelEntityType,
  { memberUserId, role, excludeHidden, scope, organizationId }: ChannelListInput,
): Promise<ChannelListNarrowing> => {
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
};

interface ListedIncluded {
  membership?: MembershipBase;
  counts?: ReadableChannelCounts;
  members?: UserMinimalBase[];
}

/** Loads requested `included` data (`membership`, `counts`, up to 3 admin `members`, plus `inheritedToolsConfig` below organization), aligned with `rows`. */
export function findChannelListIncluded(
  ctx: UserContext,
  channelType: 'organization',
  rows: ChannelRow[],
  include: string[],
): Promise<ListedIncluded[]>;
export function findChannelListIncluded(
  ctx: UserContext,
  channelType: ChannelTypeBelowOrganization,
  rows: ChannelRow[],
  include: string[],
): Promise<(ListedIncluded & { inheritedToolsConfig: ToolsConfig })[]>;
export async function findChannelListIncluded(ctx: UserContext, channelType: ChannelEntityType, rows: ChannelRow[], include: string[]) {
  const access = accessFrom(ctx);
  const [counts, members, inherited] = await Promise.all([
    include.includes('counts') ? findChannelCounts(ctx, channelType, rows) : undefined,
    include.includes('members')
      ? findMemberPreviewsByChannels(ctx, {
          channelType,
          channelIds: rows.filter((row) => readsPeople(access, channelType, row)).map(({ id }) => id),
          role: hierarchy.getMostPrivilegedRole(channelType),
          limit: 3,
        })
      : undefined,
    channelType === 'organization' ? undefined : getInheritedToolsConfigs(ctx, channelType, rows),
  ]);
  const ownMemberships = include.includes('membership') ? ctx.var.memberships.filter((membership) => membership.channelType === channelType) : [];

  return rows.map((row, index): ListedIncluded & { inheritedToolsConfig?: ToolsConfig } => {
    const membership = ownMemberships.find((candidate) => candidate.channelId === row.id);
    const rowCounts = counts?.get(row.id);
    return {
      ...(inherited && { inheritedToolsConfig: inherited[index] }),
      ...(membership && { membership: toMembershipBase(membership) }),
      ...(rowCounts && { counts: rowCounts }),
      ...(members && { members: members.get(row.id) ?? [] }),
    };
  });
}
