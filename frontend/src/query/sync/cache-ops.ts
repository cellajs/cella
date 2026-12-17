// review:unreviewed

import type { Query, QueryKey } from '@tanstack/react-query';
import { appConfig, hierarchy, type ProductEntityType } from 'shared';
import { asRecord } from 'shared/utils/as-record';
import { ApiError, isRateLimited } from '~/lib/api';
import { guardYjsOwnedFields } from '~/modules/common/description/description-columns';
import { cacheRemove, removeDetailQueriesOnceUnobserved, writeKeepingInvalidated } from '~/query/lists/cache-mutations';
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
import { isRow, listRows } from '~/query/lists/list-data';
import type { RowBase } from '~/query/lists/types';
import { isTombstone, spliceRowsIntoLists } from '~/query/lists/write-rows';
import { queryClient } from '~/query/query-client';
import type { Lane } from '~/query/sync/sync-store';
import { hasMutationOfRow } from '~/query/writes/mutation-queue';

/** While true, a remote write skips the row: optimistic state survives until the mutation's answer replaces it. */
const hasPendingMutationOfRow = (entityType: ProductEntityType, entityId: string): boolean =>
  hasMutationOfRow(queryClient, entityType, entityId, { status: 'pending' });

/** Removes a row from detail and list caches without a refetch; `organizationId` narrows the list scan. */
export function removeRow(entityType: ProductEntityType, entityId: string, organizationId?: string): void {
  if (!hasEntityQueryKeys(entityType)) return;
  const keys = getEntityQueryKeys(entityType);
  queryClient.removeQueries({ queryKey: keys.detail.byId(entityId) });
  cacheRemove(organizationId ? keys.list.org(organizationId) : keys.list.base, [{ id: entityId }]);
}

/** Invalidates a cached detail without refetching it now: its next read does. */
export function invalidateDetail(entityId: string, keys: EntityKeys): void {
  void queryClient.invalidateQueries({ queryKey: keys.detail.byId(entityId), refetchType: 'none' });
}

/** Drops cached details of rows below `channelId`, which may be an organization id, once nothing observes them. */
export function removeEntityDetailsBelow(entityType: ProductEntityType, channelId: string): void {
  const keys = getEntityQueryKeys(entityType);
  const columns = hierarchy.getOrderedAncestors(entityType).map((type) => appConfig.entityIdColumnKeys[type]);
  const below = queryClient
    .getQueriesData({ queryKey: keys.detail.base })
    .flatMap(([, row]) => (isRow(row) && columns.some((column) => asRecord(row)[column] === channelId) ? [row.id] : []));
  removeDetailQueriesOnceUnobserved(keys.detail.base, below);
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

/** Whether a filtered list's server filters may take one of `newRows`; a home list is patched directly. */
function mayTake(entityType: ProductEntityType, queryKey: QueryKey, newRows: RowBase[]): boolean {
  const filters = queryKey.slice(2).filter(isFilterSegment);
  if (!filters.length || !newRows.length) return false;
  const equalityKeys = getEqualityFilterKeys(entityType);
  return !equalityKeys || !newRows.every((row) => filtersExcludeRow(filters, asRecord(row), equalityKeys));
}

/** Whether a filtered list lacks one of `rows` that it may take. */
function lacksWrittenRow({ queryKey, state }: Query, entityType: ProductEntityType, rows: RowBase[]): boolean {
  const held = new Set(listRows<RowBase>(state.data).map(({ id }) => id));
  return mayTake(
    entityType,
    queryKey,
    rows.filter((row) => !isTombstone(row) && !held.has(row.id)),
  );
}

/**
 * Writes rows as the server answered them into every cached query of the organization that holds or takes them.
 * A detail and a row new to a list guard their Yjs-owned fields against the cached copy read before any write.
 */
export function writeServerRows(entityType: ProductEntityType, rows: RowBase[], organizationId: string): void {
  const keys = getEntityQueryKeys(entityType);
  const tombstones = rows.filter(isTombstone);
  const toApply = rows.filter((row) => {
    if (isTombstone(row)) return false;
    if (!hasPendingMutationOfRow(entityType, row.id)) return true;
    console.debug(`[CacheOps] Skipping remote apply for ${entityType}:${row.id}, has pending mutation`);
    return false;
  });
  const references = new Map(toApply.map((row) => [row.id, findInCache<RowBase>(entityType, row.id)]));

  for (const { id } of tombstones) queryClient.removeQueries({ queryKey: keys.detail.byId(id) });
  for (const row of toApply) {
    const guarded = guardYjsOwnedFields(entityType, row, references.get(row.id));
    writeKeepingInvalidated<RowBase>(keys.detail.byId(row.id), (old) => old && { ...old, ...guarded });
  }

  const { seen, spliced, sawFilteredList } = spliceRowsIntoLists(entityType, organizationId, [...tombstones, ...toApply], (entity, cachedItem) =>
    guardYjsOwnedFields(entityType, entity, cachedItem ?? references.get(entity.id)),
  );

  // A new row that no list takes stays invisible; the cause is a home list cached outside `keys.list.home`.
  if (!sawFilteredList) {
    for (const row of toApply) {
      const homeChannelId = hierarchy.resolveHomeId(entityType, row);
      if (!homeChannelId || seen.has(row.id) || spliced.has(row.id)) continue;
      console.warn(
        `[CacheOps] New ${entityType} row ${row.id} reached no list cache: ` +
          `no canonical home list ${JSON.stringify(keys.list.home(organizationId, homeChannelId))} and no filtered list to invalidate.`,
      );
    }
  }

  // Filtered lists filter on the server: a row one lacks may have come to match it, which its next read tells.
  for (const query of queryClient.getQueryCache().findAll({ queryKey: keys.list.org(organizationId) })) {
    if (query.state.data !== undefined && lacksWrittenRow(query, entityType, toApply)) query.invalidate();
  }
  // A new row is worth a read now: one invalidation per write lets the active lists refetch and place it.
  const newRows = toApply.filter((row) => !seen.has(row.id));
  if (!newRows.length) return;
  void queryClient.invalidateQueries({
    queryKey: keys.list.org(organizationId),
    predicate: ({ queryKey }) => mayTake(entityType, queryKey, newRows),
  });
}

/** The caller invalidates the lane of a range that came back short or not `ok`; only `error` may retry. */
interface RangeAnswer {
  status: 'ok' | 'overflow' | 'unsupported' | 'refused' | 'error';
  rows: RowBase[];
  /** Whether the answer reaches the range's end. */
  complete: boolean;
}

const failedRange = (status: Exclude<RangeAnswer['status'], 'ok'>): RangeAnswer => ({ status, rows: [], complete: false });

/** Reads the rows of one range; it writes nothing. */
export async function fetchRange(
  { organizationId, productType, afterSeq, untilSeq }: Lane & SeqRange,
  tenantId: string | null,
): Promise<RangeAnswer> {
  const label = `${productType} after ${afterSeq} until ${untilSeq}`;
  const rangeFetch = getEntityRangeFetch(productType);
  if (!tenantId || !rangeFetch) {
    console.debug(`[CacheOps] No ${tenantId ? 'range fetch' : 'tenantId'} for ${label}, falling back to invalidation`);
    return failedRange('unsupported');
  }

  const range = { afterSeq, untilSeq };
  try {
    const { results: rows } = await rangeFetch({ organizationId, tenantId, query: { ...range, maxPageSize: rangeChunkSize } });

    // A stream flush fetches no backlog past one chunk: the caller invalidates the range's lists.
    if (rows.length >= rangeChunkSize) {
      console.debug(`[CacheOps] Range fetch: ${label} overflows one chunk → invalidation`);
      return failedRange('overflow');
    }

    // Writing a page that ignored the range would move the cursor past deletions this client never received.
    const outside = rowOutsideRange(rows, range);
    if (outside) {
      console.warn(`[CacheOps] Range fetch: ${label} returned seq ${seqOf(outside)} → invalidation`);
      return failedRange('unsupported');
    }

    if (rows.length > 0) console.debug(`[CacheOps] Range fetch: ${label} answered ${rows.length} entities`);
    return { status: 'ok', rows, complete: rows.some((row) => (seqOf(row) ?? 0) >= untilSeq) };
  } catch (error) {
    console.warn(`[CacheOps] Range fetch failed for ${label}, falling back to invalidation`, error);
    // A refusal, as of a lane this reader lost, is final.
    return failedRange(error instanceof ApiError && error.status < 500 && !isRateLimited(error) ? 'refused' : 'error');
  }
}
