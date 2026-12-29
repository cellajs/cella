// review:unreviewed

import { entityIdColumnKey, hierarchy } from 'shared';
import { userReadFraction } from 'shared/api-constants';
import { isPageVisible } from '~/lib/page-visibility';
import { rateLimitWaitMs } from '~/lib/rate-limits';
import { everyHome, isFilterSegment } from '~/query/lists/create-query-keys';
import { hasEntityQueryKeys } from '~/query/lists/entity-query-registry';
import { getRouteOrganizationId } from '~/query/lists/route-organization';
import { queryClient } from '~/query/query-client';

/** Delay bounds (ms) clamped against the server jitter window; `min === 0` fetches live. */
export interface SyncTier {
  min: number;
  max: number;
}

const tierOnScreen: SyncTier = { min: 0, max: 0 };

/** How long after a change frame the client reads a lane on its background tier, in ms. */
export const backgroundTierMs: SyncTier = { min: 2_000, max: 30_000 };

/** True when `path` is displayed by the active route or a mounted list query. */
export function isPathOnScreen(organizationId: string, path: string): boolean {
  if (getRouteOrganizationId() !== organizationId) return false;
  const [, ...channelIds] = path.split('/');
  return channelIds.length === 0 || isShownByMountedList(channelIds);
}

// True when any active list query covers rows homed at `channelIds.at(-1)`.
function isShownByMountedList(channelIds: string[]): boolean {
  const home = channelIds.at(-1);
  const pathIds = new Set<unknown>(channelIds);
  return queryClient
    .getQueryCache()
    .findAll({ type: 'active' })
    .some(({ queryKey }) => {
      const [entityType, kind, ...segments] = queryKey;
      if (kind !== 'list' || !hasEntityQueryKeys(entityType)) return false;
      return segments.some((segment) => {
        if (segment === home || segment === everyHome) return true;
        if (!isFilterSegment(segment)) return false;
        return Object.values(segment).some((value) => pathIds.has(value)) || !specifiesChannel(segment);
      });
    });
}

// True when filters specify a channel below the organization; otherwise the list spans the org.
function specifiesChannel(filters: Record<string, unknown>): boolean {
  const channelKeys = hierarchy.channelTypesBelowOrganization.map((type) => entityIdColumnKey(type));
  return ['channelId', ...channelKeys].some((key) => {
    const value = filters[key];
    return typeof value === 'string' && value !== '';
  });
}

/** Returns live sync tier for visible on-screen paths with rate-limit headroom, else background tier. */
export function getSyncTier(organizationId: string, path: string): SyncTier {
  if (!isPathOnScreen(organizationId, path)) return backgroundTierMs;
  return !isPageVisible() || rateLimitWaitMs(userReadFraction) > 0 ? backgroundTierMs : tierOnScreen;
}
