import type { ListMyMembershipsResponse } from 'sdk';
import { hierarchy } from 'shared';
import { backgroundTierMs } from 'shared/sync/sync-pace';
import { msUntilBudget, userReadShare } from '~/lib/reported-budgets';
import { meKeys } from '~/modules/me/query';
import { findInCache } from '~/query/basic/find-in-list-cache';
import { getRouteOrganizationId } from '~/query/basic/org-tenant-ids';
import { queryClient } from '~/query/query-client';
import { isObservedChannel } from '~/query/realtime/observed-channels';

/** Bounds of the server-spread fetch delay in ms: 0 is live, and `Infinity` fetches on open only. */
export interface SyncTier {
  min: number;
  max: number;
}

const tierViewing: SyncTier = { min: 0, max: 0 };
export const tierBackground: SyncTier = backgroundTierMs;
const tierOnOpen: SyncTier = { min: Number.POSITIVE_INFINITY, max: Number.POSITIVE_INFINITY };

/** A sub-org channel is viewed when a mounted query carries its id: routes do not name every rendered channel. */
export function isViewingChannel(organizationId: string, channelId: string | null): boolean {
  const routeOrganizationId = getRouteOrganizationId();
  if (!routeOrganizationId || routeOrganizationId !== organizationId) return false;
  if (!channelId || channelId === organizationId) return true;
  return isObservedChannel(channelId);
}

/** `archived` comes from the cache alone: an uncached channel counts as live. */
function isMutedHiddenOrArchived(organizationId: string, channelId: string | null): boolean {
  const targetId = channelId ?? organizationId;
  const membership = queryClient.getQueryData<ListMyMembershipsResponse>(meKeys.memberships)?.results.find((item) => item.channelId === targetId);
  if (membership && (membership.muted || membership.hidden)) return true;
  if (targetId === organizationId) return false;
  return hierarchy.channelTypes.some((type) => type !== 'organization' && findInCache<{ id: string; archived: boolean }>(type, targetId)?.archived);
}

/** A viewed scope reads in the background while its tab is hidden or the read budget is down to the user's share. */
export function getSyncTier(organizationId: string, channelId: string | null): SyncTier {
  if (isViewingChannel(organizationId, channelId)) return document.hidden || msUntilBudget('read', userReadShare) > 0 ? tierBackground : tierViewing;
  if (isMutedHiddenOrArchived(organizationId, channelId)) return tierOnOpen;
  return tierBackground;
}
