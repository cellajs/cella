// review:unreviewed

import type { Query, QueryKey } from '@tanstack/react-query';
import type { CatchUpMyStreamResponse, MembershipBase } from 'sdk';
import type { ProductEntityType } from 'shared';
import { isRecord } from 'shared/utils/as-record';
import { whenPageVisible } from '~/lib/page-visibility';
import { cacheRemove, removeDetailQueriesById } from '~/query/lists/cache-mutations';
import { productTypeOf } from '~/query/lists/create-query-keys';
import { invalidateEmbeddingHosts, patchEmbeddingHosts } from '~/query/lists/embedding-hosts';
import { getEntityQueryKeys, getRegisteredProductEntityTypes, type SeqRange } from '~/query/lists/entity-query-registry';
import { getRouteOrganizationId } from '~/query/lists/route-organization';
import type { RowBase } from '~/query/lists/types';
import { queryClient } from '~/query/query-client';
import { rangesUnderWayOf, writeServerRows } from '~/query/sync/sync-cache';
import { cursorOf, generationOf, type Lane, resetOrg, setCursor, setLastMove, setRoles, syncStore } from '~/query/sync/sync-store';
import { rowIdsOfMutations, succeededSince } from '~/query/writes/mutation-queue';

// Every cached product query reflects all changes through its lane's cursor or is invalidated.
// Only this module advances cursors.

// #region State

// Tracks sync mutations applied while a product query fetch is in flight so its stale response cannot overwrite them.
interface ReadUnderWay {
  queryKey: QueryKey;
  startedAt: number;
  organizationId: string;
  /** Latest synced row per id written during the in-flight fetch. */
  rows: Map<string, RowBase>;
  /** True if the lane was invalidated while the fetch was in flight. */
  missed: boolean;
}

const readsUnderWay = new Map<string, ReadUnderWay>();

// #endregion

// #region The cursor moves

/** Lane sequence range scoped to one sync counter generation of its organization. */
export interface LaneRange extends Lane, SeqRange {
  /** Undefined for a range announced before the organization's first catchup, which any generation takes. */
  generation: number | undefined;
}

export const rangeOf = (organizationId: string, productType: ProductEntityType, range: SeqRange): LaneRange => ({
  organizationId,
  productType,
  ...range,
  generation: generationOf(organizationId),
});

/** Applies fetched rows (`null`: fetch failed, lane invalidated) and advances the cursor; returns applied rows, `[]` if covered, or `null` if stale. */
export function applyRange(range: LaneRange, rows: RowBase[] | null, refetch: 'active' | 'none'): RowBase[] | null {
  // Sync counters were reset or the organization was removed mid-flight.
  if (range.generation !== undefined && range.generation !== generationOf(range.organizationId)) return null;
  if (!syncStore.getState().orgs[range.organizationId]) return null;

  const cursor = cursorOf(range);
  if (cursor !== undefined && cursor >= range.untilSeq) return [];
  const applied = rows ?? [];

  writeServerRows(range.productType, applied, range.organizationId);
  patchEmbeddingHosts(range.productType, applied);
  for (const read of readsOf(range)) {
    read.organizationId = range.organizationId;
    for (const row of applied) if (read.queryKey[1] === 'list' || read.queryKey[2] === row.id) read.rows.set(row.id, row);
  }

  // Keep an uninitialized lane without a cursor until catchup sets its frontier.
  const next = cursor !== undefined ? range.untilSeq : undefined;
  const startsPast = cursor !== undefined && cursor < range.afterSeq;
  if (!rows || startsPast) invalidateLane(range, refetch, next);
  else if (next !== undefined) setCursor(range, next);
  return applied;
}

/** Invalidates the cached queries of the lane's own rows, those being read included. */
function invalidateQueriesOf(lane: Lane, refetch: 'active' | 'none'): void {
  for (const read of [...readsOf(lane), ...rangesUnderWayOf(lane)]) read.missed = true;

  const { list, detail } = getEntityQueryKeys(lane.productType);
  void queryClient.invalidateQueries({ queryKey: list.org(lane.organizationId), refetchType: refetch });
  void queryClient.invalidateQueries({
    queryKey: detail.base,
    refetchType: refetch,
    predicate: ({ state }) => isRecord(state.data) && state.data.organizationId === lane.organizationId,
  });
}

/** Invalidates all cached queries for `lane` and for the hosts that embed its rows, and optionally advances its cursor. */
export function invalidateLane(lane: Lane, refetch: 'active' | 'none', cursor?: number): void {
  if (cursor !== undefined) setCursor(lane, cursor);
  invalidateQueriesOf(lane, refetch);
  // A host can be on screen while the lane of the rows it embeds is not.
  invalidateEmbeddingHosts(lane.productType, lane.organizationId);
}

/** Records current membership roles and invalidates org lanes when roles change (range fetches cannot reflect permission shifts). */
export function noteRoles(memberships: MembershipBase[]): void {
  for (const [organizationId, { roles: known }] of Object.entries(syncStore.getState().orgs)) {
    const held = memberships.filter((membership) => membership.organizationId === organizationId);
    const roles = held.map(({ channelId, role }) => `${channelId}:${role}`).sort();
    if (known?.join() === roles.join()) continue;
    setRoles(organizationId, roles);
    if (!known) continue;
    for (const productType of getRegisteredProductEntityTypes()) invalidateLane({ organizationId, productType }, 'active');
  }
}

/** Removes rows this client can no longer access from all cached queries in `lane`. */
export function dropRows(lane: Lane, ids: string[]): void {
  const keys = getEntityQueryKeys(lane.productType);
  removeDetailQueriesById(keys.detail.base, ids);
  cacheRemove(
    keys.list.org(lane.organizationId),
    ids.map((id) => ({ id })),
  );
  for (const read of readsOf(lane)) read.missed = true;
  for (const range of rangesUnderWayOf(lane)) for (const id of ids) range.goneIds.add(id);
}

/**
 * Full reset of the organizations: each of their lanes starts at the frontier catchup returned, their cached product queries are
 * invalidated, and those on screen refetch.
 */
export function startOver(organizationIds: string[], lanes: CatchUpMyStreamResponse['lanes']): void {
  for (const organizationId of organizationIds) {
    resetOrg(organizationId);
    // Without `invalidateLane`: it refetches embedding hosts at once, also in a hidden browser tab, and every host's type is in this loop.
    for (const productType of getRegisteredProductEntityTypes()) invalidateQueriesOf({ organizationId, productType }, 'none');
  }
  for (const { organizationId, productType, frontier = 0, lastMoveSeq } of lanes) {
    if (!organizationIds.includes(organizationId)) continue;
    setCursor({ organizationId, productType }, frontier);
    if (lastMoveSeq !== undefined) setLastMove({ organizationId, productType }, lastMoveSeq);
  }
  void refetchOnScreen();
}

// Refetches only active route-org lists and details; other orgs wait for background fill or navigation.
async function refetchOnScreen(): Promise<void> {
  await whenPageVisible();
  const organizationId = getRouteOrganizationId();
  for (const { list, detail } of getRegisteredProductEntityTypes().map(getEntityQueryKeys)) {
    const invalidated = { type: 'active', predicate: ({ state }: Query) => state.isInvalidated } as const;
    // A signal missed before the reset may have started the same refetch.
    if (organizationId) void queryClient.refetchQueries({ ...invalidated, queryKey: list.org(organizationId) }, { cancelRefetch: false });
    void queryClient.refetchQueries({ ...invalidated, queryKey: detail.base }, { cancelRefetch: false });
  }
}

// #endregion

// #region Queries being read

// List keys include `organizationId`; detail keys do not, matching all in-flight details of the product type.
const readsOf = ({ organizationId, productType }: Lane): ReadUnderWay[] =>
  [...readsUnderWay.values()].filter(({ queryKey: [type, kind, id] }) => type === productType && (kind !== 'list' || id === organizationId));

// Reapplies sync updates or invalidations that occurred while a query fetch was in flight.
function repeatOnceRead(query: Query, productType: ProductEntityType, { rows, missed, startedAt, organizationId }: ReadUnderWay): void {
  if (rows.size && !missed) {
    // Skip rows updated by a local mutation that succeeded during the fetch.
    const own = rowIdsOfMutations(queryClient, productType, { predicate: (mutation) => succeededSince(mutation, startedAt) });
    writeServerRows(
      productType,
      [...rows.values()].filter(({ id }) => !own.has(id)),
      organizationId,
    );
  }
  if (missed) query.invalidate();
  // Defer refetch to a microtask so TanStack Query finishes settling the current success action.
  if (query.state.isInvalidated) {
    queueMicrotask(() => void queryClient.refetchQueries({ queryKey: query.queryKey, exact: true, type: 'active' }));
  }
}

// Runs synchronously on query cache updates before observers read stale fetch responses.
queryClient.getQueryCache().subscribe((event) => {
  const { query } = event;
  if (event.type === 'removed') readsUnderWay.delete(query.queryHash);
  const productType = productTypeOf(query.queryKey);
  if (event.type !== 'updated' || !productType) return;

  if (event.action.type === 'fetch') {
    readsUnderWay.set(query.queryHash, { queryKey: query.queryKey, startedAt: Date.now(), organizationId: '', rows: new Map(), missed: false });
  } else if (query.state.fetchStatus === 'idle') {
    const read = readsUnderWay.get(query.queryHash);
    readsUnderWay.delete(query.queryHash);
    if (!read) return;
    if (event.action.type === 'success') repeatOnceRead(query, productType, read);
    // Cancelled fetches restore pre-fetch data without mid-flight invalidations.
    else if (query.state.data !== undefined) query.invalidate();
  }
});

// #endregion
