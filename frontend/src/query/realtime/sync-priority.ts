import type { ListMyMembershipsResponse } from 'sdk';
import { hierarchy } from 'shared';
import { backgroundTierMs } from 'shared/sync/sync-pace';
import { msUntilBudget, userReadShare } from '~/lib/reported-budgets';
import { meKeys } from '~/modules/me/query';
import { findInCache } from '~/query/basic/find-in-list-cache';
import { getRouteOrganizationId } from '~/query/basic/org-tenant-ids';
import { queryClient } from '~/query/query-client';
import { isObservedChannel } from '~/query/realtime/observed-channels';

/** How soon this client wants a channel view's changes: the fetch prioritizer clamps the server-spread delay between `min` (0 is live) and `max`. `Infinity` means fetch on open only. */
export interface SyncTier {
  min: number;
  max: number;
}

const tierViewing: SyncTier = { min: 0, max: 0 };
export const tierBackground: SyncTier = backgroundTierMs;
const tierOnOpen: SyncTier = { min: Number.POSITIVE_INFINITY, max: Number.POSITIVE_INFINITY };

/** Same org, and for sub-org channel views a mounted view observes a query carrying the channel id, which covers slug routes and boards whose routes do not name every rendered channel. */
export function isViewingChannel(organizationId: string, channelId: string | null): boolean {
  const routeOrganizationId = getRouteOrganizationId();
  if (!routeOrganizationId || routeOrganizationId !== organizationId) return false;
  if (!channelId || channelId === organizationId) return true;
  return isObservedChannel(channelId);
}

/**
 * Membership `muted`/`hidden` = the user declared "not urgent" for this scope; an archived channel changes no more. The
 * archived flag is read from the cache alone: a channel not in it counts as live.
 */
function isMutedHiddenOrArchived(organizationId: string, channelId: string | null): boolean {
  const targetId = channelId ?? organizationId;
  const membership = queryClient.getQueryData<ListMyMembershipsResponse>(meKeys.memberships)?.results.find((item) => item.channelId === targetId);
  if (membership && (membership.muted || membership.hidden)) return true;
  if (targetId === organizationId) return false;
  return hierarchy.channelTypes.some((type) => type !== 'organization' && findInCache<{ id: string; archived: boolean }>(type, targetId)?.archived);
}

/**
 * The one sync priority: viewed scopes live, muted, hidden and archived scopes on open, the others in the background. A
 * viewed scope reads in the background too while its tab is hidden or the read budget is down to the user's share.
 */
export function getSyncTier(organizationId: string, channelId: string | null): SyncTier {
  if (isViewingChannel(organizationId, channelId)) return document.hidden || msUntilBudget('read', userReadShare) > 0 ? tierBackground : tierViewing;
  if (isMutedHiddenOrArchived(organizationId, channelId)) return tierOnOpen;
  return tierBackground;
}
