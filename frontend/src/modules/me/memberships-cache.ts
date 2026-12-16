// review:unreviewed

import type { MembershipBase } from 'sdk';
import { meKeys, myMembershipsQueryOptions } from '~/modules/me/query';
import { queryClient } from '~/query/query-client';

/** Null while memberships are not loaded. */
export const getCachedMemberships = (): MembershipBase[] | null => queryClient.getQueryData(myMembershipsQueryOptions().queryKey)?.results ?? null;

export const findMembership = (memberships: MembershipBase[], entityId: string): MembershipBase | null =>
  memberships.find((membership) => membership.channelId === entityId) ?? null;

export function invalidateMemberships(): void {
  void queryClient.invalidateQueries({ queryKey: meKeys.memberships, refetchType: 'active' });
}

/** The user's memberships as the server has them now, however new the cached ones are. */
export async function refetchMemberships(): Promise<MembershipBase[]> {
  await queryClient.invalidateQueries({ queryKey: meKeys.memberships, refetchType: 'active' });
  // Still invalidated, and read here, when nothing on screen shows them.
  const { results } = await queryClient.query(myMembershipsQueryOptions());
  return results;
}
