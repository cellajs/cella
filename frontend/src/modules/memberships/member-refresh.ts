// review status:unreviewed

import { isOwnWrite } from '~/lib/own-writes';
import { memberQueryKeys } from '~/modules/memberships/query';
import { isFilterSegment } from '~/query/lists/create-query-keys';
import { queryClient } from '~/query/query-client';

/** Membership ids this tab's own request answered with, each to the time its echo stops counting. */
const answeredMemberships = new Map<string, number>();
// An echo follows its answer within a second or two: a note kept longer would skip a later write's echo.
const echoMs = 10_000;

/** Notes a membership this tab's own request put in the cache: that request's echo refetches nothing. */
export function noteAnsweredMembership(id: string): void {
  const now = Date.now();
  for (const [noted, until] of answeredMemberships) {
    if (until <= now) answeredMemberships.delete(noted);
  }
  answeredMemberships.set(id, now + echoMs);
}

/** Whether a signal about membership `id` echoes this tab's cached answer; each note matches one signal. */
export function isAnsweredEcho(id: string, requestId: string | undefined): boolean {
  const until = answeredMemberships.get(id);
  answeredMemberships.delete(id);
  return until !== undefined && until > Date.now() && requestId !== undefined && isOwnWrite(requestId);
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
