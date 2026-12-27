// review:unreviewed

import type { Query, QueryKey } from '@tanstack/react-query';
import type { MembershipBase } from 'sdk';
import type { ProductEntityType } from 'shared';
import { isRecord } from 'shared/utils/as-record';
import { cacheRemove, removeDetailQueriesById } from '~/query/lists/cache-mutations';
import { productTypeOf } from '~/query/lists/create-query-keys';
import { getEntityQueryKeys, getRegisteredProductEntityTypes, type SeqRange, seqOf } from '~/query/lists/entity-query-registry';
import { getRouteOrganizationId } from '~/query/lists/route-organization';
import type { RowBase } from '~/query/lists/types';
import { queryClient } from '~/query/query-client';
import { writeServerRows } from '~/query/sync/sync-cache';
import { cursorOf, keepOrgs, type Lane, setCursor, setRoles, syncStore } from '~/query/sync/sync-store';
import { rowIdsOfMutations, succeededSince } from '~/query/writes/mutation-queue';
import { whenVisible } from '~/utils/waits';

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

// Lanes returned as `opaque` by catchup (no frontier; invalidated on every reconnect).
const opaqueLanes = new Set<string>();

// Epoch ms for the next scheduled full-reset refetch; null when none is pending.
let refetchDueAt: number | null = null;
let refetchTimer: ReturnType<typeof setTimeout> | undefined;

const opaqueKey = ({ organizationId, productType }: Lane) => `${organizationId}:${productType}`;
export const isOpaqueLane = (lane: Lane): boolean => opaqueLanes.has(opaqueKey(lane));
export const noteOpaqueLane = (lane: Lane): void => void opaqueLanes.add(opaqueKey(lane));
export const forgetOpaqueLanes = (): void => opaqueLanes.clear();

export const isRefetchDue = (): boolean => refetchDueAt !== null;
export const msUntilRefetch = (): number => Math.max(0, (refetchDueAt ?? 0) - Date.now());

// #endregion

// #region The cursor moves

/** Lane sequence range scoped to one sync counter generation. */
export interface LaneRange extends Lane, SeqRange {
  generation: number | null;
}

export const rangeOf = (organizationId: string, productType: ProductEntityType, range: SeqRange): LaneRange => ({
  organizationId,
  productType,
  ...range,
  generation: syncStore.getState().generation,
});

interface RangeRows {
  rows: RowBase[];
  /** False when the range contains changes omitted from `rows`. */
  complete: boolean;
}

/** Applies range-fetched rows and advances the cursor; returns applied rows, `[]` if already covered, or `null` if stale. */
export function applyRange(range: LaneRange, { rows, complete }: RangeRows, refetch: 'active' | 'none'): RowBase[] | null {
  const { generation, orgs } = syncStore.getState();
  // Sync counters were reset or the organization was removed mid-flight.
  if (range.generation !== generation || !orgs[range.organizationId]) return null;

  const cursor = cursorOf(range);
  if (cursor !== undefined && cursor >= range.untilSeq) return [];
  // Skip rows at or below the current cursor because a newer fetch already applied them.
  const unread = cursor === undefined ? rows : rows.filter((row) => (seqOf(row) ?? cursor + 1) > cursor);

  writeServerRows(range.productType, unread, range.organizationId);
  for (const read of readsOf(range)) {
    read.organizationId = range.organizationId;
    for (const row of unread) if (read.queryKey[1] === 'list' || read.queryKey[2] === row.id) read.rows.set(row.id, row);
  }

  // Keep an uninitialized lane without a cursor until catchup sets its frontier.
  const next = cursor !== undefined || isOpaqueLane(range) ? range.untilSeq : undefined;
  const startsPast = cursor !== undefined && cursor < range.afterSeq;
  if (!complete || startsPast) invalidateLane(range, refetch, next);
  else if (next !== undefined) setCursor(range, next);
  return unread;
}

/** Invalidates all cached queries for `lane` and optionally advances its cursor. */
export function invalidateLane(lane: Lane, refetch: 'active' | 'none', cursor?: number): void {
  if (cursor !== undefined) setCursor(lane, cursor);
  for (const read of readsOf(lane)) read.missed = true;

  const { list, detail } = getEntityQueryKeys(lane.productType);
  // Defer active refetches while a full-reset timer is already scheduled.
  const refetchType = refetchDueAt === null ? refetch : 'none';
  void queryClient.invalidateQueries({ queryKey: list.org(lane.organizationId), refetchType });
  void queryClient.invalidateQueries({
    queryKey: detail.base,
    refetchType,
    predicate: ({ state }) => isRecord(state.data) && state.data.organizationId === lane.organizationId,
  });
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
}

/** Resets all organization checkpoints, invalidates all cached product queries, and schedules an on-screen refetch after `delayMs`. */
export function startOver(delayMs: number): void {
  clearTimeout(refetchTimer);
  refetchDueAt = Date.now() + delayMs;
  refetchTimer = setTimeout(() => void refetchOnScreen(), delayMs);

  const organizationIds = new Set(Object.keys(syncStore.getState().orgs));
  keepOrgs(new Set());
  keepOrgs(organizationIds);
  for (const read of readsUnderWay.values()) read.missed = true;
  for (const { list, detail } of getRegisteredProductEntityTypes().map(getEntityQueryKeys)) {
    void queryClient.invalidateQueries({ queryKey: list.base, refetchType: 'none' });
    void queryClient.invalidateQueries({ queryKey: detail.base, refetchType: 'none' });
  }
}

// Refetches only active route-org lists and details; other orgs wait for background fill or navigation.
async function refetchOnScreen(): Promise<void> {
  refetchDueAt = null;
  await whenVisible();
  const organizationId = getRouteOrganizationId();
  for (const { list, detail } of getRegisteredProductEntityTypes().map(getEntityQueryKeys)) {
    const invalidated = { type: 'active', predicate: ({ state }: Query) => state.isInvalidated } as const;
    if (organizationId) void queryClient.refetchQueries({ ...invalidated, queryKey: list.org(organizationId) });
    void queryClient.refetchQueries({ ...invalidated, queryKey: detail.base });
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
  if (query.state.isInvalidated && !isRefetchDue()) {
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
