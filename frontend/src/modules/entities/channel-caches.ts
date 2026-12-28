// review:unreviewed

import { type ChannelEntityType, hierarchy } from 'shared';
import { isRecord } from 'shared/utils/as-record';
import { getEntityQueryKeys, hasEntityQueryKeys } from '~/query/lists/entity-query-registry';
import { queryClient } from '~/query/query-client';

export function invalidateChannelList(channelType: ChannelEntityType): void {
  if (!hasEntityQueryKeys(channelType)) return;
  // The `list` prefix covers every filtered list variant for this channel type.
  void queryClient.invalidateQueries({ queryKey: getEntityQueryKeys(channelType).list.base, refetchType: 'active' });
}

const isInOrganization = (data: unknown, organizationId: string) =>
  typeof data === 'object' &&
  data !== null &&
  'id' in data &&
  (data.id === organizationId || ('organizationId' in data && data.organizationId === organizationId));

/** Null `organizationId` means all; CDC writes a detail's membership counts after the REST response. */
export function invalidateChannelDetails(organizationId: string | null, refetchType: 'active' | 'none'): void {
  for (const channelType of hierarchy.channelTypes) {
    if (!hasEntityQueryKeys(channelType)) continue;
    void queryClient.invalidateQueries({
      queryKey: getEntityQueryKeys(channelType).detail.base,
      predicate: ({ state }) => !organizationId || isInOrganization(state.data, organizationId),
      refetchType,
    });
  }
}

/** The details of these channels, of any type: a membership change moves the counts a detail shows. */
export function invalidateChannelDetailsOf(channelIds: ReadonlySet<string>): void {
  for (const channelType of hierarchy.channelTypes) {
    if (!hasEntityQueryKeys(channelType)) continue;
    void queryClient.invalidateQueries({
      queryKey: getEntityQueryKeys(channelType).detail.base,
      predicate: ({ state: { data } }) => isRecord(data) && typeof data.id === 'string' && channelIds.has(data.id),
      refetchType: 'active',
    });
  }
}

/** Refreshes each list and detail once, however many channels are listed; organization lists are the caller's. */
export function invalidateChannelsInside(...channelIds: string[]): void {
  for (const channelType of hierarchy.channelTypes) {
    if (channelType !== 'organization') invalidateChannelList(channelType);
    if (!hasEntityQueryKeys(channelType)) continue;
    void queryClient.invalidateQueries({
      queryKey: getEntityQueryKeys(channelType).detail.base,
      predicate: ({ state: { data } }) => isRecord(data) && channelIds.some((channelId) => hierarchy.isAtOrInside(channelType, data, channelId)),
      refetchType: 'active',
    });
  }
}

export function invalidateOnMembershipChange(entityType: ChannelEntityType, entityId: string, organizationId?: string): void {
  const keys = getEntityQueryKeys(entityType);
  void queryClient.invalidateQueries({ queryKey: keys.detail.byId(entityId) });
  void queryClient.invalidateQueries({ queryKey: keys.list.base });

  if (organizationId && organizationId !== entityId) {
    const orgKeys = getEntityQueryKeys('organization');
    void queryClient.invalidateQueries({ queryKey: orgKeys.detail.byId(organizationId) });
  }
}
