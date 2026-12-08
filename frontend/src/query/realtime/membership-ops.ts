import { appConfig, type ChannelEntityType, hierarchy } from 'shared';
import { isRecord } from 'shared/utils/as-record';
import { meKeys, myMembershipsQueryOptions } from '~/modules/me/query';
import { memberQueryKeys } from '~/modules/memberships/query';
import { isFilterSegment } from '~/query/basic/create-query-keys';
import { getEntityQueryKeys, hasEntityQueryKeys } from '~/query/basic/entity-query-registry';
import { defaultStaleTime, queryClient } from '~/query/query-client';

/** Membership ids the caller's own requests returned, each with the time its stream echo stops counting. */
const ownWrites = new Map<string, number>();
// An echo arrives within a second or two; a later signal may be someone else's change to the same membership
const ownWriteMs = 10_000;

/** The stream echo of a membership the caller's own request put in the cache refetches nothing. */
export function noteOwnMembershipWrite(id: string): void {
  const now = Date.now();
  for (const [noted, until] of ownWrites) {
    if (until <= now) ownWrites.delete(noted);
  }
  ownWrites.set(id, now + ownWriteMs);
}

/** Whether a signal about membership `id` echoes the caller's own write; a write matches one signal. */
export function isOwnMembershipEcho(id: string): boolean {
  const until = ownWrites.get(id);
  ownWrites.delete(id);
  return until !== undefined && until > Date.now();
}

export function markChannelDetailsStale(): void {
  for (const channelType of appConfig.channelEntityTypes) {
    queryClient.invalidateQueries({ predicate: (query) => query.queryKey[0] === channelType && query.queryKey[1] === 'detail', refetchType: 'none' });
  }
}

export function invalidateChannelList(channelType: ChannelEntityType): void {
  if (!hasEntityQueryKeys(channelType)) return;
  // The `list` prefix covers every filtered list variant for this channel type.
  queryClient.invalidateQueries({ queryKey: getEntityQueryKeys(channelType).list.base, refetchType: 'active' });
}

/** Member and pending invitation lists of one organization, or of all when `organizationId` is null. */
export function invalidateMemberQueries(organizationId: string | null): void {
  for (const queryKey of [memberQueryKeys.list.base, ['invites', ...memberQueryKeys.list.base]]) {
    queryClient.invalidateQueries({
      queryKey,
      predicate: (query) =>
        !organizationId ||
        query.queryKey.some((segment) => isFilterSegment(segment) && 'organizationId' in segment && segment.organizationId === organizationId),
      refetchType: 'active',
    });
  }
}

const isInOrganization = (data: unknown, organizationId: string) =>
  typeof data === 'object' &&
  data !== null &&
  'id' in data &&
  (data.id === organizationId || ('organizationId' in data && data.organizationId === organizationId));

/** Null `organizationId` means all; CDC writes a detail's membership counts after the REST answer. */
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

/** Refreshes each list and detail once, however many channels are named; organization lists are the caller's. */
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

export function invalidateMemberships(): void {
  queryClient.invalidateQueries({ queryKey: meKeys.memberships, refetchType: 'active' });
}

/** `query` joins an in-flight `listMyMemberships` read, unlike `invalidateQueries`: no second fetch on app init. */
export function fetchMemberships(): Promise<unknown> {
  // A catchup within the stale time of the route loader's read fetches nothing.
  return queryClient.query({ ...myMembershipsQueryOptions(), staleTime: defaultStaleTime });
}
