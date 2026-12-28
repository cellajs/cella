// review:unreviewed

import type { Query, QueryKey } from '@tanstack/react-query';
import { appConfig, hierarchy, type ProductEntityType } from 'shared';
import { asRecord } from 'shared/utils/as-record';
import { ApiError, isRateLimited } from '~/lib/api';
import { guardYjsOwnedFields } from '~/modules/common/description/description-columns';
import { removeDetailQueriesOnceUnobserved, writeKeepingInvalidated } from '~/query/lists/cache-mutations';
import { isFilterSegment } from '~/query/lists/create-query-keys';
import { getEntityQueryKeys, getEntityRangeFetch, getEqualityFilterKeys, rangeChunkSize, type SeqRange } from '~/query/lists/entity-query-registry';
import { findInCache } from '~/query/lists/find-in-list-cache';
import { isRow, listRows } from '~/query/lists/list-data';
import type { RowBase } from '~/query/lists/types';
import { isTombstone, spliceRowsIntoLists } from '~/query/lists/write-rows';
import { queryClient } from '~/query/query-client';
import type { Lane } from '~/query/sync/sync-store';
import { rowIdsOfMutations, succeededSince } from '~/query/writes/mutation-queue';

/** Removes cached detail queries for rows under `channelId` once unobserved. */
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

// Equality filters combine with AND; missing fields on a row do not exclude it.
const filtersExcludeRow = (filters: object[], row: Record<string, unknown>, equalityKeys: readonly string[]): boolean =>
  filters
    .flatMap((filter) => Object.entries(filter))
    .some(([key, value]) => {
      if (!equalityKeys.includes(key) || !isScalar(value) || value === '') return false;
      const rowValue = row[key];
      if (rowValue === null) return true;
      return isScalar(rowValue) && String(rowValue) !== String(value);
    });

// True when a filtered list's server filters could match at least one row in `newRows`.
function mayTake(entityType: ProductEntityType, queryKey: QueryKey, newRows: RowBase[]): boolean {
  const filters = queryKey.slice(2).filter(isFilterSegment);
  if (!filters.length || !newRows.length) return false;
  const equalityKeys = getEqualityFilterKeys(entityType);
  return !equalityKeys || !newRows.every((row) => filtersExcludeRow(filters, asRecord(row), equalityKeys));
}

function lacksWrittenRow({ queryKey, state }: Query, entityType: ProductEntityType, rows: RowBase[]): boolean {
  const held = new Set(listRows<RowBase>(state.data).map(({ id }) => id));
  return mayTake(
    entityType,
    queryKey,
    rows.filter((row) => !isTombstone(row) && !held.has(row.id)),
  );
}

/** Applies server-returned rows across cached detail and list queries, preserving Yjs-owned fields and pending mutations. */
export function writeServerRows(entityType: ProductEntityType, rows: RowBase[], organizationId: string): void {
  const keys = getEntityQueryKeys(entityType);
  const tombstones = rows.filter(isTombstone);
  // Skip rows with pending mutations so optimistic state holds until the mutation response arrives.
  const pendingIds = rowIdsOfMutations(queryClient, entityType, { status: 'pending' });
  const toApply = rows.filter((row) => {
    if (isTombstone(row)) return false;
    if (!pendingIds.has(row.id)) return true;
    console.debug(`[CacheOps] Skipping remote apply for ${entityType}:${row.id}, has pending mutation`);
    return false;
  });
  const references = new Map(toApply.map((row) => [row.id, findInCache<RowBase>(entityType, row.id)]));

  for (const { id } of tombstones) queryClient.removeQueries({ queryKey: keys.detail.byId(id) });
  for (const row of toApply) {
    const guarded = guardYjsOwnedFields(entityType, row, references.get(row.id));
    writeKeepingInvalidated<RowBase>(keys.detail.byId(row.id), (old) => old && { ...old, ...guarded });
  }

  const seen = spliceRowsIntoLists(entityType, organizationId, [...tombstones, ...toApply], (entity, cachedItem) =>
    guardYjsOwnedFields(entityType, entity, cachedItem ?? references.get(entity.id)),
  );

  // Invalidate filtered lists that might now include a newly modified row.
  for (const query of queryClient.getQueryCache().findAll({ queryKey: keys.list.org(organizationId) })) {
    if (query.state.data !== undefined && lacksWrittenRow(query, entityType, toApply)) query.invalidate();
  }
  // Trigger active refetches for filtered lists that may include newly created rows.
  const newRows = toApply.filter((row) => !seen.has(row.id));
  if (!newRows.length) return;
  void queryClient.invalidateQueries({
    queryKey: keys.list.org(organizationId),
    predicate: ({ queryKey }) => mayTake(entityType, queryKey, newRows),
  });
}

interface RangeUnderWay extends Lane {
  /** Ids that left the lane while the range was fetched. */
  goneIds: Set<string>;
  /** True if the lane was invalidated while the range was fetched. */
  missed: boolean;
}

const rangesUnderWay = new Set<RangeUnderWay>();

/** The ranges of `lane` being fetched: a response can predate a removal that no range repeats. */
export const rangesUnderWayOf = ({ organizationId, productType }: Lane): RangeUnderWay[] =>
  [...rangesUnderWay].filter((range) => range.organizationId === organizationId && range.productType === productType);

/**
 * Fetches the rows of one sequence range without writing to the query cache; leaves out rows this tab wrote or dropped while the fetch ran.
 * @returns null when the lane's queries must be fetched again: more rows than one chunk, a rejection that no second try changes, or a lane invalidated meanwhile
 * @throws a failure that a second try may change
 */
export async function fetchRange({ organizationId, productType, afterSeq, untilSeq }: Lane & SeqRange): Promise<RowBase[] | null> {
  const label = `${productType} after ${afterSeq} until ${untilSeq}`;
  const rangeFetch = getEntityRangeFetch(productType);
  if (!rangeFetch) throw new Error(`${productType} registers no range fetch`);

  const startedAt = Date.now();
  const pendingAtStart = rowIdsOfMutations(queryClient, productType, { status: 'pending' });
  const underWay: RangeUnderWay = { organizationId, productType, goneIds: new Set(), missed: false };
  rangesUnderWay.add(underWay);
  try {
    const { results } = await rangeFetch({ organizationId, query: { afterSeq, untilSeq, maxPageSize: rangeChunkSize } });
    console.debug(`[CacheOps] Range fetch: ${label} returned ${results.length} entities`);
    // A full chunk may stop short of the range.
    if (results.length >= rangeChunkSize || underWay.missed) return null;

    // The response may predate the copy a write of this tab stored while the fetch ran.
    const succeeded = rowIdsOfMutations(queryClient, productType, { predicate: (mutation) => succeededSince(mutation, startedAt) });
    return results.filter(({ id }) => !pendingAtStart.has(id) && !succeeded.has(id) && !underWay.goneIds.has(id));
  } catch (error) {
    console.warn(`[CacheOps] Range fetch failed for ${label}`, error);
    if (error instanceof ApiError && error.status < 500 && !isRateLimited(error)) return null;
    throw error;
  } finally {
    rangesUnderWay.delete(underWay);
  }
}
