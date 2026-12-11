// review status:unreviewed

import { appConfig, hierarchy, pathSegments } from 'shared';
import { backgroundTierMs } from 'shared/sync/sync-pace';
import { msUntilBudget, userReadShare } from '~/lib/reported-budgets';
import { isFilterSegment } from '~/query/lists/create-query-keys';
import { hasEntityQueryKeys } from '~/query/lists/entity-query-registry';
import { getRouteOrganizationId } from '~/query/lists/org-tenant-ids';
import { queryClient } from '~/query/query-client';

/** Whether filters name a channel below the organization; a list whose filters name none spans the organization. */
function namesChannel(filters: Record<string, unknown>, organizationId: string): boolean {
  const channelKeys = hierarchy.channelTypes.flatMap((type) => (type === 'organization' ? [] : [appConfig.entityIdColumnKeys[type]]));
  return ['channelId', ...channelKeys].some((key) => {
    const value = filters[key];
    return typeof value === 'string' && value !== '' && value !== organizationId;
  });
}

/** Whether a mounted list shows rows homed at the last of `channelIds`, the path's channels below the organization. */
function isShownByMountedList(organizationId: string, channelIds: string[]): boolean {
  const home = channelIds.at(-1);
  const pathIds = new Set<unknown>(channelIds);
  return queryClient
    .getQueryCache()
    .findAll({ type: 'active' })
    .some(({ queryKey }) => {
      const [entityType, kind, ...segments] = queryKey;
      if (kind !== 'list' || !hasEntityQueryKeys(entityType)) return false;
      return segments.some((segment) => {
        if (segment === home) return true;
        if (!isFilterSegment(segment)) return false;
        return Object.values(segment).some((value) => pathIds.has(value)) || !namesChannel(segment, organizationId);
      });
    });
}

/** The fetch prioritizer clamps a range's server-spread delay between `min` and `max`; a `min` of 0 reads live. */
export interface SyncTier {
  min: number;
  max: number;
}

const tierOnScreen: SyncTier = { min: 0, max: 0 };
const tierBackground: SyncTier = backgroundTierMs;

/** Rows below the organization show when a mounted list reads them: slug and board routes do not name every home. */
export function isPathOnScreen(organizationId: string, path: string): boolean {
  if (getRouteOrganizationId() !== organizationId) return false;
  const [, ...channelIds] = pathSegments(path);
  return channelIds.length === 0 || isShownByMountedList(organizationId, channelIds);
}

/** The one sync priority: rows on screen read live, the others in the background. */
export function getSyncTier(organizationId: string, path: string): SyncTier {
  if (!isPathOnScreen(organizationId, path)) return tierBackground;
  return document.hidden || msUntilBudget('read', userReadShare) > 0 ? tierBackground : tierOnScreen;
}
