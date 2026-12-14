// review:unreviewed

import { type ChannelEntityType, type ChannelTypeBelowOrganization, type EntityRole, hierarchy } from 'shared';
import type { ToolsConfig } from 'shared/tools-config';
import type { UserContext } from '#/core/context';
import { AppError } from '#/core/error';
import { type ChannelListFilters, hiddenChannelIds, ownChannelIds } from '#/modules/entities/channel-list-queries';
import { readChannelCounts } from '#/modules/entities/entities-queries';
import type { ReadableChannelCounts } from '#/modules/entities/helpers/channel-counts';
import { getInheritedToolsConfigs } from '#/modules/entities/inherited-tools-config';
import { type MembershipBaseModel, toMembershipBase } from '#/modules/memberships/helpers/select';
import { findMemberPreviewsByChannels, findOrganizationIdsWhereSeen } from '#/modules/memberships/memberships-queries';
import { accessFrom } from '#/permissions/access';
import type { ChannelRow } from '#/permissions/read-grants';
import { readsPeople } from '#/permissions/visible-people';
import type { UserMinimalBase } from '#/schemas/minimal-base';

interface ChannelListInput {
  memberUserId?: string;
  role?: EntityRole;
  excludeHidden?: boolean;
  /** `organization` lists every row the caller reads in `organizationId`; a list of organizations takes none. */
  scope?: 'memberships' | 'organization';
  organizationId?: string;
}

/**
 * Which rows a channel list narrows to, out of those the caller reads: the caller's memberships, another user's
 * (`memberUserId`) in the organizations where the caller sees that user, or every row of one organization with
 * `scope: 'organization'`. The list itself narrows to `organizationId`, through `channelListQuery`.
 * @throws 400 `invalid_request` (`organization_scope`) when `scope: 'organization'` comes without `organizationId`, or
 * with `memberUserId` or `role`.
 * @throws 403 `forbidden` when `role` or `excludeHidden` filters another user's list.
 * @throws 403 `forbidden` (`entityType: 'user'`) for a user the caller sees nowhere, missing and unseen alike.
 */
export const resolveChannelListFilters = async (
  ctx: UserContext,
  channelType: ChannelEntityType,
  { memberUserId, role, excludeHidden, scope, organizationId }: ChannelListInput,
): Promise<Pick<ChannelListFilters, 'channelIds' | 'hiddenChannelIds' | 'memberUserId' | 'organizationIds'>> => {
  if (scope === 'organization') {
    // It lists one organization, and `memberUserId` and `role` describe a membership list: refused, never ignored.
    if (!organizationId || memberUserId || role) {
      throw new AppError(400, 'invalid_request', 'warn', { entityType: channelType, meta: { reason: 'organization_scope' } });
    }
    return { hiddenChannelIds: excludeHidden ? hiddenChannelIds(ctx, channelType) : undefined };
  }

  if (memberUserId && memberUserId !== ctx.var.user.id) {
    // Another user's roles and hidden memberships are theirs alone: filtering by them is refused, never ignored.
    if (role || excludeHidden) {
      throw new AppError(403, 'forbidden', 'warn', { entityType: channelType, meta: { reason: 'other_user_membership' } });
    }
    // Listed only where the caller sees that user, unless the caller is a system admin.
    const whereCallerSeesUser = ctx.var.isSystemAdmin
      ? undefined
      : await findOrganizationIdsWhereSeen(ctx, { userId: memberUserId, access: accessFrom(ctx) });
    // The same 403 for a missing user and an unseen one: the answer never tells whether a user exists.
    if (whereCallerSeesUser?.length === 0) throw new AppError(403, 'forbidden', 'warn', { entityType: 'user' });
    return { memberUserId, organizationIds: whereCallerSeesUser };
  }

  return { channelIds: ownChannelIds(ctx, channelType, { role, excludeHidden }) };
};

interface ListedIncluded {
  membership?: MembershipBaseModel;
  counts?: ReadableChannelCounts;
  members?: UserMinimalBase[];
}

/**
 * Each listed channel's `included`, aligned with `rows`: the caller's own membership, the counts they may read and
 * up to three admins of each channel whose people they read, as `include` asks. Below the organization every row
 * also holds its inherited tools layer.
 */
export function readChannelListIncluded(
  ctx: UserContext,
  channelType: 'organization',
  rows: ChannelRow[],
  include: string[],
): Promise<ListedIncluded[]>;
export function readChannelListIncluded(
  ctx: UserContext,
  channelType: ChannelTypeBelowOrganization,
  rows: ChannelRow[],
  include: string[],
): Promise<(ListedIncluded & { inheritedToolsConfig: ToolsConfig })[]>;
export async function readChannelListIncluded(ctx: UserContext, channelType: ChannelEntityType, rows: ChannelRow[], include: string[]) {
  const access = accessFrom(ctx);
  const [counts, members, inherited] = await Promise.all([
    include.includes('counts') ? readChannelCounts(ctx, channelType, rows) : undefined,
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
