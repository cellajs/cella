import type { StreamSignal } from 'sdk';
import { type EntityType, hierarchy } from 'shared';
import { asRecord } from 'shared/utils/as-record';
import { invalidateMemberships } from '~/modules/me/memberships-cache';
import { myMembershipsQueryOptions } from '~/modules/me/query';
import { invalidateMemberQueries } from '~/modules/memberships/member-refresh';
import { cacheRemove, removeDetailQueriesOnceUnobserved } from '~/query/lists/cache-mutations';
import { invalidateEmbeddingHosts } from '~/query/lists/embedding-hosts';
import { getEntityQueryKeys, getRegisteredProductEntityTypes, hasEntityQueryKeys } from '~/query/lists/entity-query-registry';
import { forEachListQuery, getQueryItems } from '~/query/lists/list-data';
import type { ItemData } from '~/query/lists/types';
import { queryClient } from '~/query/query-client';
import { invalidateUndelivered } from '~/query/sync/fetch-prioritizer';
import { publishRowsMissed, publishRowsRemoved } from '~/query/sync/sync-events';
import { syncStore } from '~/query/sync/sync-store';

/** The product types a channel below the organization may hold: those with an ancestor under it. */
const productTypesBelowChannels = () =>
  getRegisteredProductEntityTypes().filter((type) => hierarchy.getOrderedAncestors(type).some((ancestor) => ancestor !== 'organization'));

/** Removes the cached rows of `entityType` at or inside `channelId` from its lists and details, and returns them. */
function removeAtOrInside(entityType: EntityType, channelId: string): ItemData[] {
  const keys = getEntityQueryKeys(entityType);
  const found = new Map<string, ItemData>();
  const collect = (row: ItemData) => {
    if (hierarchy.isAtOrInside(entityType, asRecord(row), channelId)) found.set(row.id, row);
  };
  forEachListQuery(keys.list.base, (_, data) => {
    for (const row of getQueryItems(data)) collect(row);
  });
  for (const [, detail] of queryClient.getQueriesData<ItemData>({ queryKey: keys.detail.base })) if (detail) collect(detail);
  if (found.size === 0) return [];

  cacheRemove(keys.list.base, [...found.values()]);
  removeDetailQueriesOnceUnobserved(keys.detail.base, found.keys());
  return [...found.values()];
}

/**
 * Drops the cached channels at or inside a deleted channel and the product rows below them, each product announced as
 * a delete. The whole subtree goes in this one pass: a cascade sends one signal, for its root.
 * @returns The ids of the channels it dropped.
 */
function dropChannel(organizationId: string, channelId: string): Set<string> {
  for (const productType of productTypesBelowChannels()) {
    for (const row of removeAtOrInside(productType, channelId)) {
      const homeChannelId = hierarchy.resolveDeepestAncestorId(productType, row);
      publishRowsRemoved({ productType, organizationId, channelId: homeChannelId, ids: [row.id], tombstones: false });
    }
  }

  const droppedIds = new Set([channelId]);
  for (const channelType of hierarchy.channelTypes) {
    if (channelType === 'organization' || !hasEntityQueryKeys(channelType)) continue;
    for (const row of removeAtOrInside(channelType, channelId)) droppedIds.add(row.id);
  }
  return droppedIds;
}

/**
 * Drops what is cached at and below a deleted channel, then marks the organization's lists of every type a channel
 * holds, which also count rows never cached. Missed while away, it names no channel: only the marks run, and none
 * when a start-over refetch is due, which loads every synced list.
 */
export function handleChannelDeleted({ organizationId, subjectId }: StreamSignal): void {
  if (!organizationId) return;
  const droppedIds = subjectId ? dropChannel(organizationId, subjectId) : new Set<string>();

  // The channels' memberships and invitations left by the same cascade.
  invalidateMemberQueries(organizationId);
  if (!subjectId && syncStore.getState().refetchDueAt !== null) return;

  const productTypes = productTypesBelowChannels();
  // The channel's id stands for the path of the rows it held: its ancestors are not read here.
  const path = subjectId ? `${organizationId}/${subjectId}` : organizationId;
  for (const productType of productTypes) {
    invalidateEmbeddingHosts(productType, organizationId);
    invalidateUndelivered(productType, organizationId, [path], false);
  }

  // A delete missed while away leaves the unseen recount and the memberships to the catchup that reported it.
  if (droppedIds.size === 0) return;
  publishRowsMissed({ productTypes });
  const memberships = queryClient.getQueryData(myMembershipsQueryOptions().queryKey)?.results ?? [];
  if (memberships.some(({ channelId }) => droppedIds.has(channelId))) invalidateMemberships();
}
