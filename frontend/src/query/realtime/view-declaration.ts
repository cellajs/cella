import type { ListMyMembershipsResponse } from 'sdk';
import { meKeys } from '~/modules/me/query';
import { queryClient } from '~/query/query-client';
import { syncStore } from '~/query/realtime/sync-store';

/** Matches the stored orgs to the cached memberships: catchup declares one view per stored org and entity type. */
export function declareViewsFromMemberships(): void {
  const data = queryClient.getQueryData<ListMyMembershipsResponse>(meKeys.memberships);
  // Prune only against a loaded cache: `data` is undefined until memberships arrive.
  if (!data) return;

  const store = syncStore.getState();
  const memberOrganizationIds = new Set(data.results.map((membership) => membership.organizationId));
  for (const organizationId of Object.keys(syncStore.getState().orgs)) {
    if (!memberOrganizationIds.has(organizationId)) store.removeOrg(organizationId);
  }
  // A new organization needs an entry for the next catchup to declare its views and store their baselines.
  for (const organizationId of memberOrganizationIds) if (!syncStore.getState().orgs[organizationId]) store.trackOrg(organizationId);
}
