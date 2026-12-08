import { appConfig, type ChannelEntityType, hierarchy } from 'shared';
import { isRecord } from 'shared/utils/as-record';
import { getEntityQueryKeys, hasEntityQueryKeys } from '~/query/lists/entity-query-registry';
import { queryClient } from '~/query/query-client';

/** Marks every cached channel detail, to be read again when next shown. */
export function markChannelDetailsStale(): void {
  for (const channelType of appConfig.channelEntityTypes) {
    queryClient.invalidateQueries({ predicate: (query) => query.queryKey[0] === channelType && query.queryKey[1] === 'detail', refetchType: 'none' });
  }
}

/** Refetches where shown, else marks, every list of `channelType`; nothing for a type without registered query keys. */
export function invalidateChannelList(channelType: ChannelEntityType): void {
  if (!hasEntityQueryKeys(channelType)) return;
  // The `list` prefix covers every filtered list variant for this channel type.
  queryClient.invalidateQueries({ queryKey: getEntityQueryKeys(channelType).list.base, refetchType: 'active' });
}

const isInOrganization = (data: unknown, organizationId: string) =>
  typeof data === 'object' &&
  data !== null &&
  'id' in data &&
  (data.id === organizationId || ('organizationId' in data && data.organizationId === organizationId));

/** Channel details of one organization or, without one, of all, whose membership counts CDC writes after the REST answer. */
export function invalidateChannelDetails(organizationId: string | null): void {
  for (const channelType of appConfig.channelEntityTypes) {
    if (!hasEntityQueryKeys(channelType)) continue;
    queryClient.invalidateQueries({
      queryKey: getEntityQueryKeys(channelType).detail.base,
      predicate: ({ state }) => !organizationId || isInOrganization(state.data, organizationId),
      refetchType: 'active',
    });
  }
}

/**
 * Refetches where shown, else marks, the lists of the channel types below the organization, and the details of the
 * named channels and of the channels inside them, after a change that reaches into them, such as an archive or an
 * arrangement of their pages. Each list and detail once, however many channels are named. A named organization's
 * detail is among them, and its lists are the caller's to refresh.
 */
export function invalidateChannelsInside(...channelIds: string[]): void {
  for (const channelType of hierarchy.channelTypes) {
    if (channelType !== 'organization') invalidateChannelList(channelType);
    if (!hasEntityQueryKeys(channelType)) continue;
    queryClient.invalidateQueries({
      queryKey: getEntityQueryKeys(channelType).detail.base,
      predicate: ({ state: { data } }) => isRecord(data) && channelIds.some((channelId) => hierarchy.isAtOrInside(channelType, data, channelId)),
      refetchType: 'active',
    });
  }
}

/** Invalidate an entity's detail + list (and parent-org detail if nested) after a membership change, to resync counts. */
export function invalidateOnMembershipChange(entityType: ChannelEntityType, entityId: string, organizationId?: string): void {
  const keys = getEntityQueryKeys(entityType);
  queryClient.invalidateQueries({ queryKey: keys.detail.byId(entityId) });
  queryClient.invalidateQueries({ queryKey: keys.list.base });

  if (organizationId && organizationId !== entityId) {
    const orgKeys = getEntityQueryKeys('organization');
    queryClient.invalidateQueries({ queryKey: orgKeys.detail.byId(organizationId) });
  }
}
