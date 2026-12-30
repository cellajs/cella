// review:unreviewed

import { type ChannelEntityType, type ChannelTypeBelowOrganization, hierarchy } from 'shared';
import type { ToolsConfig } from 'shared/tools-config';
import type { ActorBinding, ActorContext, UserContext } from '#/core/context';
import { userActorRef, type WithActorRefs, withActorRef, withActorRefs } from '#/modules/actors/actor-refs';
import { findChannelCounts } from '#/modules/entities/entities-queries';
import { buildZeroCounts } from '#/modules/entities/helpers/build-zero-counts';
import type { ChannelCounts, ReadableChannelCounts } from '#/modules/entities/helpers/channel-counts';
import { getInheritedToolsConfigs } from '#/modules/entities/inherited-tools-config';
import { isMembershipRow, type MembershipBase, toMembershipBase } from '#/modules/memberships/helpers/select';
import { findMemberPreviewsByChannels } from '#/modules/memberships/memberships-queries';
import { accessFrom } from '#/permissions/access';
import type { ChannelRow } from '#/permissions/read-grants';
import { readsPeople } from '#/permissions/readable-people';
import type { IncludeOption } from '#/schemas/common-schemas';
import type { UserMinimalBase } from '#/schemas/minimal-base';

type ResponseRow = ChannelRow & { updatedBy: string | null; toolsConfig?: ToolsConfig };

interface ResponseInclude {
  counts: boolean;
  membership: boolean;
}

interface ResponseIncluded {
  membership?: MembershipBase;
  counts?: ReadableChannelCounts;
}

/**
 * A channel row as one response returns it: its writers as references, and in `included` the counts the caller may
 * read and the caller's membership when asked for. Below the organization it also holds its inherited tools layer.
 * A module with counts of its own merges them into the result.
 * @param binding - A service account's binding is no membership row: only a user's membership is returned.
 */
export function toChannelResponse<R extends ResponseRow>(
  ctx: ActorContext,
  channelType: 'organization',
  row: R,
  binding: ActorBinding | null,
  include: ResponseInclude,
): Promise<WithActorRefs<R> & { included: ResponseIncluded }>;
export function toChannelResponse<R extends ResponseRow>(
  ctx: ActorContext,
  channelType: ChannelTypeBelowOrganization,
  row: R,
  binding: ActorBinding | null,
  include: ResponseInclude,
): Promise<WithActorRefs<R> & { included: ResponseIncluded & { inheritedToolsConfig: ToolsConfig } }>;
export async function toChannelResponse<R extends ResponseRow>(
  ctx: ActorContext,
  channelType: ChannelEntityType,
  row: R,
  binding: ActorBinding | null,
  include: ResponseInclude,
): Promise<WithActorRefs<R> & { included: ResponseIncluded & { inheritedToolsConfig?: ToolsConfig } }> {
  const [counts, withRefs, inherited] = await Promise.all([
    include.counts ? findChannelCounts(ctx, channelType, [row]).then((byId) => byId.get(row.id)) : undefined,
    withActorRef(ctx, row),
    channelType === 'organization' ? undefined : getInheritedToolsConfigs(ctx, channelType, [row]),
  ]);
  const membership = include.membership && binding && isMembershipRow(binding) ? toMembershipBase(binding) : undefined;
  return {
    ...withRefs,
    included: { ...(inherited && { inheritedToolsConfig: inherited[0] }), ...(membership && { membership }), ...(counts && { counts }) },
  };
}

interface ListedIncluded extends ResponseIncluded {
  members?: UserMinimalBase[];
}

/**
 * Channel rows of a list page as its response returns them, in the order of `rows`: their writers as references, and in
 * `included` what `include` asks for: the caller's own membership, the counts they may read and up to 3 `members` of the
 * most privileged role. Below the organization each also holds its inherited tools layer.
 */
export function toListedChannelResponses<R extends ResponseRow>(
  ctx: UserContext,
  channelType: 'organization',
  rows: R[],
  include: IncludeOption[],
): Promise<(WithActorRefs<R> & { included: ListedIncluded })[]>;
export function toListedChannelResponses<R extends ResponseRow>(
  ctx: UserContext,
  channelType: ChannelTypeBelowOrganization,
  rows: R[],
  include: IncludeOption[],
): Promise<(WithActorRefs<R> & { included: ListedIncluded & { inheritedToolsConfig: ToolsConfig } })[]>;
export async function toListedChannelResponses<R extends ResponseRow>(
  ctx: UserContext,
  channelType: ChannelEntityType,
  rows: R[],
  include: IncludeOption[],
): Promise<(WithActorRefs<R> & { included: ListedIncluded & { inheritedToolsConfig?: ToolsConfig } })[]> {
  const access = accessFrom(ctx);
  const [withRefs, counts, members, inherited] = await Promise.all([
    withActorRefs(ctx, rows),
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

  return withRefs.map((row, index) => {
    const membership = ownMemberships.find((candidate) => candidate.channelId === row.id);
    const rowCounts = counts?.get(row.id);
    return {
      ...row,
      included: {
        ...(inherited && { inheritedToolsConfig: inherited[index] }),
        ...(membership && { membership: toMembershipBase(membership) }),
        ...(rowCounts && { counts: rowCounts }),
        ...(members && { members: members.get(row.id) ?? [] }),
      },
    };
  });
}

interface CreatedIncluded {
  membership: MembershipBase;
  counts: ChannelCounts;
}

/**
 * Channel rows a create just inserted, as its response returns them: the creator as writer and membership in `included`.
 * Their counts hold the creator alone: CDC has counted nothing for a new channel yet.
 * Below the organization each also holds its inherited tools layer.
 * @param memberships - The creator's memberships the create inserted, one per row.
 * @throws Error for a row without its membership in `memberships`.
 */
export function toCreatedChannelResponses<R extends ResponseRow>(
  ctx: UserContext & ActorContext,
  channelType: 'organization',
  rows: R[],
  memberships: MembershipBase[],
): Promise<(WithActorRefs<R> & { included: CreatedIncluded })[]>;
export function toCreatedChannelResponses<R extends ResponseRow>(
  ctx: UserContext & ActorContext,
  channelType: ChannelTypeBelowOrganization,
  rows: R[],
  memberships: MembershipBase[],
): Promise<(WithActorRefs<R> & { included: CreatedIncluded & { inheritedToolsConfig: ToolsConfig } })[]>;
export async function toCreatedChannelResponses<R extends ResponseRow>(
  ctx: UserContext & ActorContext,
  channelType: ChannelEntityType,
  rows: R[],
  memberships: MembershipBase[],
): Promise<(WithActorRefs<R> & { included: CreatedIncluded & { inheritedToolsConfig?: ToolsConfig } })[]> {
  const membershipByChannelId = new Map(memberships.map((membership) => [membership.channelId, membership]));
  const [withRefs, inherited] = await Promise.all([
    withActorRefs(ctx, rows, [userActorRef(ctx.var.user)]),
    channelType === 'organization' ? undefined : getInheritedToolsConfigs(ctx, channelType, rows),
  ]);
  return withRefs.map((row, index) => {
    const membership = membershipByChannelId.get(row.id);
    if (!membership) throw new Error(`Created ${channelType} ${row.id} has no creator's membership to return`);
    return {
      ...row,
      included: {
        ...(inherited && { inheritedToolsConfig: inherited[index] }),
        membership: toMembershipBase(membership),
        counts: buildZeroCounts(channelType, membership.role),
      },
    };
  });
}
