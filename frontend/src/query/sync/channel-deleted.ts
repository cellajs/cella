// review:unreviewed

import type { StreamSignal } from 'sdk';
import { type EntityType, hierarchy } from 'shared';
import { asRecord } from 'shared/utils/as-record';
import { invalidateMemberships } from '~/modules/me/memberships-cache';
import { myMembershipsQueryOptions } from '~/modules/me/query';
import { invalidateMemberQueries } from '~/modules/memberships/member-refresh';
import { cacheRemove, removeDetailQueriesOnceUnobserved } from '~/query/lists/cache-mutations';
import { invalidateEmbeddingHosts } from '~/query/lists/embedding-hosts';
import { getEntityQueryKeys, getRegisteredProductEntityTypes, hasEntityQueryKeys } from '~/query/lists/entity-query-registry';
import { forEachListQuery, isRow, listRows } from '~/query/lists/list-data';
import type { RowBase } from '~/query/lists/types';
import { queryClient } from '~/query/query-client';
import { invalidateUndelivered } from '~/query/sync/fetch-prioritizer';
import { isRefetchDue } from '~/query/sync/sync-cursor';
import { emitRowsMissed, emitRowsRemoved } from '~/query/sync/sync-events';

const productTypesBelowChannels = () =>
  getRegisteredProductEntityTypes().filter((type) => hierarchy.getOrderedAncestors(type).some((ancestor) => ancestor !== 'organization'));

function removeAtOrInside(entityType: EntityType, channelId: string): RowBase[] {
  const keys = getEntityQueryKeys(entityType);
  const found = new Map<string, RowBase>();
  const collect = (row: RowBase) => {
    if (hierarchy.isAtOrInside(entityType, asRecord(row), channelId)) found.set(row.id, row);
  };
  forEachListQuery(keys.list.base, (_, data) => {
    for (const row of listRows(data)) collect(row);
  });
  for (const [, detail] of queryClient.getQueriesData({ queryKey: keys.detail.base })) if (isRow(detail)) collect(detail);
  if (found.size === 0) return [];

  cacheRemove(keys.list.base, [...found.values()]);
  removeDetailQueriesOnceUnobserved(keys.detail.base, found.keys());
  return [...found.values()];
}

// Drops the entire cached subtree in one pass because a cascade emits one signal for its root.
function dropChannel(organizationId: string, channelId: string): Set<string> {
  for (const productType of productTypesBelowChannels()) {
    for (const row of removeAtOrInside(productType, channelId)) {
      const homeChannelId = hierarchy.resolveHomeId(productType, row);
      emitRowsRemoved({ productType, organizationId, channelId: homeChannelId, ids: [row.id], softDeleted: false });
    }
  }

  const droppedIds = new Set([channelId]);
  for (const channelType of hierarchy.channelTypes) {
    if (channelType === 'organization' || !hasEntityQueryKeys(channelType)) continue;
    for (const row of removeAtOrInside(channelType, channelId)) droppedIds.add(row.id);
  }
  return droppedIds;
}

/** Removes cached entries at or below a deleted channel and invalidates org lists (skips list invalidation if a full reset is due). */
export function handleChannelDeleted({ organizationId, subjectId }: StreamSignal): void {
  if (!organizationId) return;
  const droppedIds = subjectId ? dropChannel(organizationId, subjectId) : new Set<string>();

  // Cascade-deleted memberships and invitations require invalidation.
  invalidateMemberQueries(organizationId);
  if (!subjectId && isRefetchDue()) return;

  const productTypes = productTypesBelowChannels();
  const path = subjectId ? `${organizationId}/${subjectId}` : organizationId;
  for (const productType of productTypes) {
    invalidateEmbeddingHosts(productType, organizationId);
    invalidateUndelivered(productType, organizationId, path, false);
  }

  // Catchup handles recounts and membership refreshes for signals missed while disconnected.
  if (droppedIds.size === 0) return;
  emitRowsMissed({ productTypes });
  const memberships = queryClient.getQueryData(myMembershipsQueryOptions().queryKey)?.results ?? [];
  if (memberships.some(({ channelId }) => droppedIds.has(channelId))) invalidateMemberships();
}
