// review:unreviewed

import type { StreamSignal } from 'sdk';
import { isOwnWrite } from '~/lib/own-writes';
import { invalidateChannelDetails, invalidateChannelDetailsOf } from '~/modules/entities/channel-caches';
import { memberQueryKeys } from '~/modules/memberships/query';
import { isFilterSegment } from '~/query/lists/create-query-keys';
import { queryClient } from '~/query/query-client';
import { spreadMoment } from '~/query/sync/fetch-prioritizer';

/** Membership ids in the response to this tab's own request, each to the time its echo stops counting. */
const returnedMemberships = new Map<string, number>();
// An echo follows its response within a second or two: a note kept longer would skip a later write's echo.
const echoMs = 10_000;

/** Notes a membership this tab's own request put in the cache: that request's echo refetches nothing. */
export function noteReturnedMembership(id: string): void {
  const now = Date.now();
  for (const [noted, until] of returnedMemberships) {
    if (until <= now) returnedMemberships.delete(noted);
  }
  returnedMemberships.set(id, now + echoMs);
}

/** Whether a signal about membership `id` echoes this tab's cached response; each note matches one signal. */
export function isReturnedEcho(id: string, requestId: string | undefined): boolean {
  const until = returnedMemberships.get(id);
  returnedMemberships.delete(id);
  return until !== undefined && until > Date.now() && requestId !== undefined && isOwnWrite(requestId);
}

/** Member and pending invitation lists of one organization, or of all when `organizationId` is null. */
export function invalidateMemberQueries(organizationId: string | null): void {
  invalidateMemberLists((filters) => !organizationId || filters.organizationId === organizationId);
}

/** Member and pending invitation lists whose filter set passes `picks`. */
function invalidateMemberLists(picks: (filters: Record<string, unknown>) => boolean): void {
  for (const queryKey of [memberQueryKeys.list.base, ['invites', ...memberQueryKeys.list.base]]) {
    void queryClient.invalidateQueries({
      queryKey,
      predicate: (query) => query.queryKey.some((segment) => isFilterSegment(segment) && picks(segment)),
      refetchType: 'active',
    });
  }
}

/** How long a refresh waits for more signals: an import of members sends one per membership, in one burst. */
const burstMs = 100;

/** What the waiting refresh reads again: single channels, and whole organizations (all of them for null) after a missed signal. */
const owed = { organizationIds: new Set<string | null>(), channelIds: new Set<string>() };
let refreshTimer: ReturnType<typeof setTimeout> | undefined;
let refreshDueAt = Number.POSITIVE_INFINITY;

/**
 * Reads the member lists and counts of the signal's channel again, at this client's moment in its `jitterWindow`.
 * One read covers every signal that arrives before it; a signal without a channel covers its organization.
 */
export function refreshMembersAtSlot({
  organizationId,
  channelId,
  jitterWindow,
}: Pick<StreamSignal, 'organizationId' | 'channelId' | 'jitterWindow'>): void {
  if (channelId) owed.channelIds.add(channelId);
  else owed.organizationIds.add(organizationId);

  const dueAt = Date.now() + Math.max(burstMs, spreadMoment(`membership.changed:${organizationId}`, jitterWindow ?? 0));
  // A later signal never postpones the read an earlier one waits for.
  if (dueAt >= refreshDueAt) return;
  clearTimeout(refreshTimer);
  refreshDueAt = dueAt;
  refreshTimer = setTimeout(refreshOwed, dueAt - Date.now());
}

function refreshOwed(): void {
  const organizationIds = [...owed.organizationIds];
  const channelIds = new Set(owed.channelIds);
  owed.organizationIds.clear();
  owed.channelIds.clear();
  refreshTimer = undefined;
  refreshDueAt = Number.POSITIVE_INFINITY;

  for (const organizationId of organizationIds) {
    invalidateMemberQueries(organizationId);
    invalidateChannelDetails(organizationId, 'active');
  }
  if (channelIds.size === 0) return;
  invalidateMemberLists((filters) => typeof filters.channelId === 'string' && channelIds.has(filters.channelId));
  invalidateChannelDetailsOf(channelIds);
}
