// review:unreviewed

import { appConfig, type ProductEntityType } from 'shared';
import { asRecord, isRecord } from 'shared/utils/as-record';
import { writeKeepingInvalidated } from '~/query/lists/cache-mutations';
import { getEntityQueryKeys, hasEntityQueryKeys } from '~/query/lists/entity-query-registry';
import { findInCache } from '~/query/lists/find-in-list-cache';
import { forEachListQuery, isRow, mapListRows } from '~/query/lists/list-data';
import type { RowBase } from '~/query/lists/types';
import { isTombstone } from '~/query/lists/write-rows';
import { queryClient } from '~/query/query-client';

const embeddingsOf = (embeddedProductType: ProductEntityType) =>
  appConfig.productEmbeddings.filter((embedding) => embedding.embeddedProductType === embeddedProductType);

/** Patches the hosts of rows a range fetch brought, once those rows are written to the cache: a tombstone leaves its hosts. */
export function patchEmbeddingHosts(embeddedProductType: ProductEntityType, rows: RowBase[]): void {
  if (embeddingsOf(embeddedProductType).length === 0) return;
  const fresh = new Map<string, RowBase>();
  const removedIds = new Set<string>();
  for (const row of rows) {
    if (isTombstone(row)) removedIds.add(row.id);
    // The cached copy holds an own write still pending, which the fetched row lacks.
    else fresh.set(row.id, findInCache<RowBase>(embeddedProductType, row.id) ?? row);
  }
  patchHosts(embeddedProductType, fresh, removedIds);
}

/** Patches the hosts of rows this client changed or lost; an update's fresh row must already be cached. */
export function patchEmbeddingHostsOf(embeddedProductType: ProductEntityType, ids: string[], kind: 'update' | 'remove'): void {
  const fresh = new Map<string, RowBase>();
  for (const id of kind === 'update' ? ids : []) {
    const row = findInCache<RowBase>(embeddedProductType, id);
    if (row) fresh.set(id, row);
  }
  patchHosts(embeddedProductType, fresh, new Set(kind === 'remove' ? ids : []));
}

function patchHosts(embeddedProductType: ProductEntityType, fresh: Map<string, RowBase>, removedIds: Set<string>): void {
  if (fresh.size === 0 && removedIds.size === 0) return;
  for (const { hostProductType, hostColumn } of embeddingsOf(embeddedProductType)) {
    if (!hasEntityQueryKeys(hostProductType)) continue;
    const keys = getEntityQueryKeys(hostProductType);

    forEachListQuery(keys.list.base, (queryKey, data) => {
      const patched = mapListRows(data, (items) => patchItems(items, hostColumn, fresh, removedIds));
      writeKeepingInvalidated(queryKey, () => patched);
    });

    for (const [queryKey, host] of queryClient.getQueriesData({ queryKey: keys.detail.base })) {
      if (!isRow(host)) continue;
      const patched = patchSingleHost(host, hostColumn, fresh, removedIds);
      writeKeepingInvalidated(queryKey, () => patched);
    }
  }
}

/**
 * The hosts of an embedded product refetch: a patch cannot put back a stripped copy or apply an older row.
 * @public
 */
export function invalidateEmbeddingHosts(
  embeddedProductType: ProductEntityType,
  organizationId: string,
  refetchType: 'active' | 'none' = 'active',
): void {
  for (const { hostProductType } of embeddingsOf(embeddedProductType)) {
    if (!hasEntityQueryKeys(hostProductType)) continue;
    const keys = getEntityQueryKeys(hostProductType);
    void queryClient.invalidateQueries({ queryKey: keys.list.org(organizationId), refetchType });
    // Host detail keys omit `organizationId`; filter by cached row data.
    void queryClient.invalidateQueries({
      queryKey: keys.detail.base,
      refetchType,
      predicate: ({ state }) => isRecord(state.data) && state.data.organizationId === organizationId,
    });
  }
}

function patchItems(items: RowBase[], hostColumn: string, fresh: Map<string, RowBase>, removedIds: Set<string>): RowBase[] {
  let mutated = false;
  const result = items.map((item) => {
    const patched = patchSingleHost(item, hostColumn, fresh, removedIds);
    if (patched !== item) mutated = true;
    return patched;
  });
  return mutated ? result : items;
}

/** Returns `host` itself when nothing changes. */
function patchSingleHost(host: RowBase, hostColumn: string, fresh: Map<string, RowBase>, removedIds: Set<string>): RowBase {
  const record = asRecord(host);
  const embedded = record[hostColumn];

  // An id-array column holds no copy to refresh: only a removal patches it.
  if (Array.isArray(embedded) && embedded.every((item) => typeof item === 'string')) {
    const ids: string[] = embedded;
    if (!ids.some((id) => removedIds.has(id))) return host;
    return { ...host, [hostColumn]: ids.filter((id) => !removedIds.has(id)) };
  }

  if (Array.isArray(embedded)) {
    const needsPatch = embedded.some((item: { id?: string }) => item.id && (fresh.has(item.id) || removedIds.has(item.id)));
    if (!needsPatch) return host;

    let replaced = false;
    const patched = embedded
      .filter((item: { id?: string }) => !item.id || !removedIds.has(item.id))
      .map((item: { id?: string; updatedAt?: string }) => {
        const freshRow = item.id ? fresh.get(item.id) : undefined;
        if (!freshRow || !isFresher(item, freshRow)) return item;
        replaced = true;
        return freshRow;
      });

    // With nothing changed, the host itself returns: a rewrite would make its query fresh with unchanged data.
    if (!replaced && patched.length === embedded.length) return host;
    return { ...host, [hostColumn]: patched };
  }

  return host;
}

/** A cached copy of the same age stays: replacing it could undo a concurrent edit. */
function isFresher(cached: Record<string, unknown>, fresh: RowBase): boolean {
  const freshUpdatedAt = asRecord(fresh).updatedAt;
  return typeof cached.updatedAt !== 'string' || !cached.updatedAt || (typeof freshUpdatedAt === 'string' && freshUpdatedAt > cached.updatedAt);
}
