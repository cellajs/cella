import { appConfig, type ChannelEntityType, hierarchy } from 'shared';
import { isRecord } from 'shared/utils/as-record';
import { isOwnWrite } from '~/lib/own-writes';
import { meKeys, myMembershipsQueryOptions } from '~/modules/me/query';
import { memberQueryKeys } from '~/modules/memberships/query';
import { isFilterSegment } from '~/query/basic/create-query-keys';
import { getEntityQueryKeys, hasEntityQueryKeys } from '~/query/basic/entity-query-registry';
import { getCachedMemberships } from '~/query/enrichment/helpers';
import { defaultStaleTime, queryClient } from '~/query/query-client';

/** Memberships this tab's own request answered with and put in the cache, each until the time its echo stops counting. */
const answeredMemberships = new Map<string, number>();
// An echo follows its answer within a second or two: a note kept longer would skip the echo of a later write, such as a leave.
const echoMs = 10_000;

/** Notes a membership this tab's own request answered with and put in the cache: that request's echo on the stream refetches nothing. */
export function noteAnsweredMembership(id: string): void {
  const now = Date.now();
  for (const [noted, until] of answeredMemberships) {
    if (until <= now) answeredMemberships.delete(noted);
  }
  answeredMemberships.set(id, now + echoMs);
}

/** Whether a signal about membership `id` echoes a request of this tab whose answer the cache holds; a note matches one signal. */
export function isAnsweredEcho(id: string, requestId: string | undefined): boolean {
  const until = answeredMemberships.get(id);
  answeredMemberships.delete(id);
  return until !== undefined && until > Date.now() && requestId !== undefined && isOwnWrite(requestId);
}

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

/** Member lists and pending invitation lists, of one organization or, without one, of all. */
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

/** useMenu rebuilds on this. */
export function invalidateMemberships(): void {
  queryClient.invalidateQueries({ queryKey: meKeys.memberships, refetchType: 'active' });
}

/**
 * Refetches the user's memberships where shown, else marks them.
 * @returns The organizations where a role then differs from the cached one, a gained and a lost membership included.
 *   One read may bring the changes of several signals: every membership is compared, not the signal's alone. Without
 *   a fresh read, as offline, the roles are unknown and `organizationId` alone is answered.
 */
export async function refetchMembershipRoles(organizationId: string): Promise<Set<string>> {
  const roles = () => new Map((getCachedMemberships() ?? []).map((membership) => [membership.id, membership]));
  const before = roles();
  await queryClient.invalidateQueries({ queryKey: meKeys.memberships, refetchType: 'active' });
  if (queryClient.getQueryState(meKeys.memberships)?.isInvalidated !== false) return new Set([organizationId]);

  const after = roles();
  const changed = new Set<string>();
  for (const [id, membership] of before) if (after.get(id)?.role !== membership.role) changed.add(membership.organizationId);
  for (const [id, membership] of after) if (!before.has(id)) changed.add(membership.organizationId);
  return changed;
}

/** `query` deduplicates against an in-flight listMyMemberships, which invalidateQueries would not, avoiding a redundant fetch on app init. */
export function fetchMemberships(): Promise<unknown> {
  // A catchup within the stale time of the route loader's read fetches nothing.
  return queryClient.query({ ...myMembershipsQueryOptions(), staleTime: defaultStaleTime });
}
