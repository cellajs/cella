import { pathSegments } from 'shared';
import { backgroundTierMs } from 'shared/sync/sync-pace';
import { msUntilBudget, userReadShare } from '~/lib/reported-budgets';
import { getRouteOrganizationId } from '~/query/basic/org-tenant-ids';
import { isObservedPath } from '~/query/realtime/observed-channels';

/** How soon this client wants a range's changes: the fetch prioritizer clamps the server-spread delay between `min` (0 is live) and `max`. */
export interface SyncTier {
  min: number;
  max: number;
}

const tierViewing: SyncTier = { min: 0, max: 0 };
const tierBackground: SyncTier = backgroundTierMs;

/**
 * Whether rows of `path`, a frame's product path with the organization first, show in the route organization: homed at
 * the organization, or read by a mounted list, which covers slug routes and boards whose routes do not name every home.
 */
export function isViewingPath(organizationId: string, path: string): boolean {
  if (getRouteOrganizationId() !== organizationId) return false;
  const [, ...channelIds] = pathSegments(path);
  return channelIds.length === 0 || isObservedPath(organizationId, channelIds);
}

/**
 * The one sync priority: rows on screen read live, the others in the background. Rows on screen read in the background
 * too while their tab is hidden or the read budget is down to the user's share.
 */
export function getSyncTier(organizationId: string, path: string): SyncTier {
  if (!isViewingPath(organizationId, path)) return tierBackground;
  return document.hidden || msUntilBudget('read', userReadShare) > 0 ? tierBackground : tierViewing;
}
