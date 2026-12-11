// review status:unreviewed

import { hierarchy, type ProductEntityType } from 'shared';

export const seenKeys = { unseenCounts: ['me', 'unseen', 'counts'] };

/** A row's badge channel; mark-seen, unseen counts and unseen-sync group rows the same way. */
export const getSeenChannelId = (entityType: ProductEntityType, entity: Record<string, unknown> & { organizationId: string }): string =>
  hierarchy.resolveHomeId(entityType, entity) ?? entity.organizationId;

/** Mirrors the server's unseen exclusions; an app's feed filters belong here too. */
export const matchesUnseenFilters = (_entityType: ProductEntityType, row: Record<string, unknown>): boolean => row.publishedAt !== null;
