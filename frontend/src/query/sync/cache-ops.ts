import { appConfig, hierarchy, type ProductEntityType } from 'shared';
import { asRecord } from 'shared/utils/as-record';
import { guardYjsOwnedFields } from '~/modules/common/description/yjs-owned-fields';
import { cacheRemove, removeDetailQueriesOnceUnobserved, writeKeepingMark } from '~/query/lists/cache-mutations';
import { type EntityKeys, isFilterSegment } from '~/query/lists/create-query-keys';
import {
  getEntityQueryKeys,
  getEntityRangeFetch,
  getEqualityFilterKeys,
  hasEntityQueryKeys,
  rangeChunkSize,
  rowOutsideRange,
  type SeqRange,
  seqOf,
} from '~/query/lists/entity-query-registry';
import { findInCache } from '~/query/lists/find-in-list-cache';
import type { RowBase } from '~/query/lists/types';
import { isTombstone, spliceRowsIntoLists } from '~/query/lists/write-rows';
import { queryClient } from '~/query/query-client';
import { hasMutationOfRow } from '~/query/writes/mutation-queue';

/** While true, a remote write skips the row: optimistic state survives until the mutation's answer replaces it. */
const hasPendingMutationOfRow = (entityType: ProductEntityType, entityId: string): boolean =>
  hasMutationOfRow(queryClient, entityType, entityId, { status: 'pending' });

/** Removes one row from detail and list caches without triggering a refetch; an organizationId narrows the list scan to that org. */
export function removeRow(entityType: ProductEntityType, entityId: string, organizationId?: string): void {
  if (!hasEntityQueryKeys(entityType)) return;
  const keys = getEntityQueryKeys(entityType);
  queryClient.removeQueries({ queryKey: keys.detail.byId(entityId) });
  cacheRemove(organizationId ? keys.list.org(organizationId) : keys.list.base, [{ id: entityId }]);
}

/** Marks a cached detail for a refetch at its next read, without refetching it now. */
export function markDetailStale(entityId: string, keys: EntityKeys): void {
  queryClient.invalidateQueries({ queryKey: keys.detail.byId(entityId), refetchType: 'none' });
}

/** Drops cached details of rows below `channelId`, which may be an organization id, once nothing observes them. */
export function removeEntityDetailsBelow(entityType: ProductEntityType, channelId: string): void {
  const keys = getEntityQueryKeys(entityType);
  const columns = hierarchy.getOrderedAncestors(entityType).map((type) => appConfig.entityIdColumnKeys[type]);
  const below = queryClient
    .getQueriesData<RowBase>({ queryKey: keys.detail.base })
    .flatMap(([, row]) => (row && columns.some((column) => asRecord(row)[column] === channelId) ? [row.id] : []));
  removeDetailQueriesOnceUnobserved(keys.detail.base, below);
}

export function invalidateEntityListForOrg(keys: EntityKeys, organizationId: string, refetchType: 'active' | 'none' | 'all' = 'active'): void {
  queryClient.invalidateQueries({ queryKey: keys.list.org(organizationId), refetchType });
}

const isScalar = (value: unknown): value is string | number | boolean =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';

/** Filters combine with AND: one declared key excludes the row, unless the row lacks the field. */
const filtersExcludeRow = (filters: object[], row: Record<string, unknown>, equalityKeys: readonly string[]): boolean =>
  filters
    .flatMap((filter) => Object.entries(filter))
    .some(([key, value]) => {
      if (!equalityKeys.includes(key) || !isScalar(value) || value === '') return false;
      const rowValue = row[key];
      if (rowValue === null) return true;
      return isScalar(rowValue) && String(rowValue) !== String(value);
    });

/** Skips home lists, which are patched directly, and lists whose filters exclude every new row. */
function invalidateFilteredLists(entityType: ProductEntityType, organizationId: string, newRows: RowBase[]): void {
  const equalityKeys = getEqualityFilterKeys(entityType);
  queryClient.invalidateQueries({
    queryKey: getEntityQueryKeys(entityType).list.org(organizationId),
    predicate: (query) => {
      const filters = query.queryKey.slice(2).filter(isFilterSegment);
      if (!filters.length) return false;
      if (!equalityKeys || !newRows.length) return true;
      return !newRows.every((row) => filtersExcludeRow(filters, asRecord(row), equalityKeys));
    },
  });
}

/**
 * A detail and a row new to a list guard their Yjs-owned fields against the cached copy read before any write.
 * @returns The rows every list lacked, for the caller to invalidate filtered lists once.
 */
function applyServerRows(entityType: ProductEntityType, rows: RowBase[], organizationId: string): RowBase[] {
  const keys = getEntityQueryKeys(entityType);
  const tombstones = rows.filter(isTombstone);
  const live = rows.filter((row) => {
    if (isTombstone(row)) return false;
    if (!hasPendingMutationOfRow(entityType, row.id)) return true;
    console.debug(`[CacheOps] Skipping remote apply for ${entityType}:${row.id}, has pending mutation`);
    return false;
  });
  const references = new Map(live.map((row) => [row.id, findInCache<RowBase>(entityType, row.id)]));

  for (const { id } of tombstones) queryClient.removeQueries({ queryKey: keys.detail.byId(id) });
  for (const row of live) {
    const guarded = guardYjsOwnedFields(entityType, row, references.get(row.id));
    writeKeepingMark<RowBase>(keys.detail.byId(row.id), (old) => old && { ...old, ...guarded });
  }

  const { seen, spliced, sawFilteredList } = spliceRowsIntoLists(entityType, organizationId, [...tombstones, ...live], {
    isRemoved: isTombstone,
    removeOnParentChannelChange: true,
    rowFor: (entity, cachedItem) => guardYjsOwnedFields(entityType, entity, cachedItem ?? references.get(entity.id)),
  });

  // A new row that no list takes stays invisible; the cause is a home list cached outside `keys.list.home`.
  if (!sawFilteredList) {
    for (const row of live) {
      const homeChannelId = hierarchy.resolveDeepestAncestorId(entityType, row);
      if (!homeChannelId || seen.has(row.id) || spliced.has(row.id)) continue;
      console.warn(
        `[CacheOps] New ${entityType} row ${row.id} reached no list cache: ` +
          `no canonical home list ${JSON.stringify(keys.list.home(organizationId, homeChannelId))} and no filtered list to invalidate.`,
      );
    }
  }

  return live.filter((row) => !seen.has(row.id));
}

/**
 * `overflow` and `unsupported` deliver no row and `error` may retry; the caller marks the lists of a range that came back
 * short or not at all.
 */
interface RangeFetchResult {
  status: 'ok' | 'overflow' | 'unsupported' | 'error';
  items: RowBase[];
  /** Highest seq actually returned; 0 when empty. */
  reachedSeq: number;
}

const failedRange = (status: Exclude<RangeFetchResult['status'], 'ok'>): RangeFetchResult => ({ status, items: [], reachedSeq: 0 });

export async function fetchRangeAndPatch(
  entityType: ProductEntityType,
  organizationId: string,
  tenantId: string | null,
  range: SeqRange,
): Promise<RangeFetchResult> {
  if (!tenantId) {
    console.debug(`[CacheOps] No tenantId for ${entityType} range fetch, falling back to invalidation`);
    return failedRange('unsupported');
  }

  const rangeFetch = getEntityRangeFetch(entityType);
  if (!rangeFetch) return failedRange('unsupported');

  const { afterSeq, untilSeq } = range;
  const label = `${entityType} after ${afterSeq} until ${untilSeq}`;
  try {
    const { results: items } = await rangeFetch({ organizationId, tenantId, query: { ...range, maxPageSize: rangeChunkSize } });

    // A stream flush fetches no backlog past one chunk: the caller marks the range's lists.
    if (items.length >= rangeChunkSize) {
      console.debug(`[CacheOps] Range fetch: ${label} overflows one chunk → invalidation`);
      return failedRange('overflow');
    }

    // Patching a page that ignored the range would move the cursor past deletions this client never received.
    const outside = rowOutsideRange(items, range);
    if (outside) {
      console.warn(`[CacheOps] Range fetch: ${label} returned seq ${seqOf(outside)} → invalidation`);
      return failedRange('unsupported');
    }

    const newRows = applyServerRows(entityType, items, organizationId);

    // Filtered lists filter on the server: one invalidation per flush lets the active lists refetch and place new rows.
    if (newRows.length) invalidateFilteredLists(entityType, organizationId, newRows);

    if (items.length > 0) console.debug(`[CacheOps] Range fetch: ${label} patched ${items.length} entities`);
    const reachedSeq = items.reduce((max, item) => Math.max(max, seqOf(item) ?? 0), 0);
    return { status: 'ok', items, reachedSeq };
  } catch (error) {
    console.warn(`[CacheOps] Range fetch failed for ${label}, falling back to invalidation`, error);
    return failedRange('error');
  }
}
