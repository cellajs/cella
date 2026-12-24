// review:unreviewed

import { isOwnWrite } from '~/lib/own-writes';
import { memberQueryKeys } from '~/modules/memberships/query';
import { isFilterSegment } from '~/query/lists/create-query-keys';
import { queryClient } from '~/query/query-client';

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
  for (const queryKey of [memberQueryKeys.list.base, ['invites', ...memberQueryKeys.list.base]]) {
    void queryClient.invalidateQueries({
      queryKey,
      predicate: (query) =>
        !organizationId ||
        query.queryKey.some((segment) => isFilterSegment(segment) && 'organizationId' in segment && segment.organizationId === organizationId),
      refetchType: 'active',
    });
  }
}
