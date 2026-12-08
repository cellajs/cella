import type { MembershipBase } from 'sdk';
import { meKeys, myMembershipsQueryOptions } from '~/modules/me/query';
import { defaultStaleTime, queryClient } from '~/query/query-client';

/** Null while memberships are not loaded. */
export const getCachedMemberships = (): MembershipBase[] | null => queryClient.getQueryData(myMembershipsQueryOptions().queryKey)?.results ?? null;

export const findMembership = (memberships: MembershipBase[], entityId: string): MembershipBase | null =>
  memberships.find((membership) => membership.channelId === entityId) ?? null;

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
