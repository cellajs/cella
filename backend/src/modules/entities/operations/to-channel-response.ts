// review:unreviewed

import type { ChannelEntityType, ChannelTypeBelowOrganization } from 'shared';
import type { ToolsConfig } from 'shared/tools-config';
import type { ActorBinding, ActorContext, UserContext } from '#/core/context';
import { userActorRef, type WithActorRefs, withActorRef, withActorRefs } from '#/modules/actors/actor-refs';
import { readChannelCounts } from '#/modules/entities/entities-queries';
import { buildZeroCounts } from '#/modules/entities/helpers/build-zero-counts';
import type { ChannelCounts, ReadableChannelCounts } from '#/modules/entities/helpers/channel-counts';
import { getInheritedToolsConfigs } from '#/modules/entities/inherited-tools-config';
import { isMembershipRow, type MembershipBase, toMembershipBase } from '#/modules/memberships/helpers/select';
import type { ChannelRow } from '#/permissions/read-grants';

type ResponseRow = ChannelRow & { createdBy: string | null; updatedBy: string | null; toolsConfig?: ToolsConfig };

interface ResponseInclude {
  counts: boolean;
  membership: boolean;
}

export interface ResponseIncluded {
  membership?: MembershipBase;
  counts?: ReadableChannelCounts;
}

/**
 * A channel row as one response answers it: its writers as references, and in `included` the counts the caller may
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
    include.counts ? readChannelCounts(ctx, channelType, [row]).then((byId) => byId.get(row.id)) : undefined,
    withActorRef(ctx, row),
    channelType === 'organization' ? undefined : getInheritedToolsConfigs(ctx, channelType, [row]),
  ]);
  const membership = include.membership && binding && isMembershipRow(binding) ? toMembershipBase(binding) : undefined;
  return {
    ...withRefs,
    included: { ...(inherited && { inheritedToolsConfig: inherited[0] }), ...(membership && { membership }), ...(counts && { counts }) },
  };
}

interface CreatedIncluded {
  membership: MembershipBase;
  counts: ChannelCounts;
}

/**
 * Channel rows a create just inserted, as its response answers them: the creator as writer and membership in `included`.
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
    if (!membership) throw new Error(`Created ${channelType} ${row.id} has no creator's membership to answer with`);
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
