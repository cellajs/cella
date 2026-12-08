import type { StreamChange } from 'sdk';
import { appConfig, type ProductEntityType } from 'shared';
import { asRecord, isRecord } from 'shared/utils/as-record';
import { writeKeepingMark } from '~/query/lists/cache-mutations';
import { getEntityQueryKeys, hasEntityQueryKeys } from '~/query/lists/entity-query-registry';
import { findInCache } from '~/query/lists/find-in-list-cache';
import { forEachListQuery, mapListRows } from '~/query/lists/list-data';
import type { RowBase } from '~/query/lists/types';
import { queryClient } from '~/query/query-client';

/** Patches stale embedded references in every host column that `productEmbeddings` declares for this product. */
export function patchEmbeddingHosts(hint: NonNullable<StreamChange['propagation']>): void {
  const { embeddedProductType, update, remove } = hint;
  const embeddings = appConfig.productEmbeddings.filter((embedding) => embedding.embeddedProductType === embeddedProductType);
  if (embeddings.length === 0 || (update.length === 0 && remove.length === 0)) return;

  const updateSet = new Set(update);
  const removeSet = new Set(remove);

  // The caller guarantees the fresh embedded data is already cached.
  const freshEmbedded = new Map<string, RowBase>();
  for (const id of update) {
    const data = findInCache<RowBase>(embeddedProductType, id);
    if (data) freshEmbedded.set(id, data);
  }

  for (const { hostProductType, hostColumn } of embeddings) patchHostCaches(hostProductType, hostColumn, updateSet, removeSet, freshEmbedded);
}

function patchHostCaches(
  hostProductType: ProductEntityType,
  hostColumn: string,
  updateSet: Set<string>,
  removeSet: Set<string>,
  freshEmbedded: Map<string, RowBase>,
): void {
  if (!hasEntityQueryKeys(hostProductType)) return;

  const keys = getEntityQueryKeys(hostProductType);

  forEachListQuery(keys.list.base, (queryKey, data) => {
    const patched = mapListRows(data, (items) => patchItems(items, hostColumn, updateSet, removeSet, freshEmbedded));
    writeKeepingMark(queryKey, () => patched);
  });

  for (const [queryKey, host] of queryClient.getQueriesData<RowBase>({ queryKey: keys.detail.base })) {
    if (!host) continue;
    const patched = patchSingleHost(host, hostColumn, updateSet, removeSet, freshEmbedded);
    writeKeepingMark(queryKey, () => patched);
  }
}

/** Optimistic propagation for the write steps: the actor's cache updates without waiting on the stream. An update's fresh row must already be cached. */
export function patchEmbeddingHostsOf(embeddedProductType: ProductEntityType, ids: string[], kind: 'update' | 'remove'): void {
  patchEmbeddingHosts({ embeddedProductType, update: kind === 'update' ? ids : [], remove: kind === 'remove' ? ids : [] });
}

/**
 * The hosts of an embedded product read again: propagation cannot put back a copy it stripped, nor replace a copy with an older row.
 * @public
 */
export function invalidateEmbeddingHosts(embeddedProductType: ProductEntityType, organizationId: string): void {
  for (const embedding of appConfig.productEmbeddings) {
    if (embedding.embeddedProductType !== embeddedProductType) continue;
    if (!hasEntityQueryKeys(embedding.hostProductType)) continue;
    const keys = getEntityQueryKeys(embedding.hostProductType);
    queryClient.invalidateQueries({ queryKey: keys.list.org(organizationId) });
    // A host's detail holds the same copies under a key that names no organization.
    queryClient.invalidateQueries({
      queryKey: keys.detail.base,
      predicate: ({ state }) => isRecord(state.data) && state.data.organizationId === organizationId,
    });
  }
}

function patchItems(
  items: RowBase[],
  hostColumn: string,
  updateSet: Set<string>,
  removeSet: Set<string>,
  freshEmbedded: Map<string, RowBase>,
): RowBase[] {
  let mutated = false;
  const result = items.map((item) => {
    const patched = patchSingleHost(item, hostColumn, updateSet, removeSet, freshEmbedded);
    if (patched !== item) mutated = true;
    return patched;
  });
  return mutated ? result : items;
}

/** A cached copy of the same age stays: replacing it could undo a concurrent edit. */
function isFresher(cached: { updatedAt?: string }, fresh: RowBase): boolean {
  const freshUpdatedAt = asRecord(fresh).updatedAt;
  return !cached.updatedAt || (!!freshUpdatedAt && freshUpdatedAt > cached.updatedAt);
}

/** Returns `host` itself when nothing changes. */
function patchSingleHost(
  host: RowBase,
  hostColumn: string,
  updateSet: Set<string>,
  removeSet: Set<string>,
  freshEmbedded: Map<string, RowBase>,
): RowBase {
  const record = asRecord(host);
  const embedded = record[hostColumn];

  // An id-array column holds no copy to refresh: only a removal patches it.
  if (Array.isArray(embedded) && embedded.every((item) => typeof item === 'string')) {
    const ids: string[] = embedded;
    if (!ids.some((id) => removeSet.has(id))) return host;
    return { ...host, [hostColumn]: ids.filter((id) => !removeSet.has(id)) };
  }

  if (Array.isArray(embedded)) {
    const needsPatch = embedded.some((item: { id?: string }) => item.id && (updateSet.has(item.id) || removeSet.has(item.id)));
    if (!needsPatch) return host;

    let replaced = false;
    const patched = embedded
      .filter((item: { id?: string }) => !item.id || !removeSet.has(item.id))
      .map((item: { id?: string; updatedAt?: string }) => {
        const fresh = item.id && updateSet.has(item.id) ? freshEmbedded.get(item.id) : undefined;
        if (!fresh || !isFresher(item, fresh)) return item;
        replaced = true;
        return fresh;
      });

    // With nothing changed, the host itself returns: a rewrite would mark its query fresh with unchanged data.
    if (!replaced && patched.length === embedded.length) return host;
    return { ...host, [hostColumn]: patched };
  }

  if (embedded && typeof embedded === 'object' && 'id' in embedded) {
    const cached = embedded as { id: string; updatedAt?: string };
    if (removeSet.has(cached.id)) return { ...host, [hostColumn]: null };
    const fresh = updateSet.has(cached.id) ? freshEmbedded.get(cached.id) : undefined;
    if (fresh && isFresher(cached, fresh)) return { ...host, [hostColumn]: fresh };
  }

  return host;
}
