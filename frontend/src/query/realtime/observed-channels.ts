import { appConfig, hierarchy } from 'shared';
import { isFilterSegment } from '~/query/basic/create-query-keys';
import { hasEntityQueryKeys } from '~/query/basic/entity-query-registry';
import { queryClient } from '~/query/query-client';

/** Whether a list's filters name a channel below the organization: a list whose filters name none spans the organization. */
function namesChannel(filters: Record<string, unknown>, organizationId: string): boolean {
  const channelKeys = hierarchy.channelTypes.flatMap((type) => (type === 'organization' ? [] : [appConfig.entityIdColumnKeys[type]]));
  return ['channelId', ...channelKeys].some((key) => {
    const value = filters[key];
    return typeof value === 'string' && value !== '' && value !== organizationId;
  });
}

/**
 * Whether an active product list shows rows homed at the last of `channelIds`, a product path's channels below the
 * organization: its home list, a feed of one of those channels, or a list whose filters name no channel. Prefetched
 * queries have no observers and do not count.
 */
export function isObservedPath(organizationId: string, channelIds: string[]): boolean {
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
