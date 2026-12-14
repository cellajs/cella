// review:unreviewed

import type { ChannelEntityType, ChannelTypeBelowOrganization } from 'shared';
import type { ToolsConfig } from 'shared/tools-config';
import type { ActorBinding, ActorContext } from '#/core/context';
import { type WithActorRefs, withActorRef } from '#/modules/actors/actor-refs';
import { readChannelCounts } from '#/modules/entities/entities-queries';
import type { ReadableChannelCounts } from '#/modules/entities/helpers/channel-counts';
import { getInheritedToolsConfigs } from '#/modules/entities/inherited-tools-config';
import { isMembershipRow, type MembershipBaseModel, toMembershipBase } from '#/modules/memberships/helpers/select';
import type { ChannelRow } from '#/permissions/read-grants';

type ResponseRow = ChannelRow & { createdBy: string | null; updatedBy: string | null; toolsConfig?: ToolsConfig };

interface ResponseInclude {
  counts: boolean;
  membership: boolean;
}

export interface ResponseIncluded {
  membership?: MembershipBaseModel;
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
