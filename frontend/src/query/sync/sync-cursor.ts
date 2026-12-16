// review:unreviewed

import type { Query, QueryKey } from '@tanstack/react-query';
import type { MembershipBase } from 'sdk';
import type { ProductEntityType } from 'shared';
import { isRecord } from 'shared/utils/as-record';
import { productTypeOf } from '~/query/lists/create-query-keys';
import { getEntityQueryKeys, getRegisteredProductEntityTypes, type SeqRange, seqOf } from '~/query/lists/entity-query-registry';
import { getRouteOrganizationId } from '~/query/lists/org-tenant-ids';
import type { RowBase } from '~/query/lists/types';
import { queryClient } from '~/query/query-client';
import { removeRow, writeServerRows } from '~/query/sync/cache-ops';
import { cursorOf, keepOrgs, setCursor, setRoles, syncStore, type View } from '~/query/sync/sync-store';
import { rowIdsOfMutations, succeededSince } from '~/query/writes/mutation-queue';
import { whenVisible } from '~/utils/waits';

// A cached product query holds every change up to its view's cursor, or it is invalidated.
// Only this file moves a cursor, so only this file can break that.

// #region State

/** What sync did to a product query while it was being read: the answer may lack it, and replaces the cached rows. */
interface ReadUnderWay {
  queryKey: QueryKey;
  startedAt: number;
  organizationId: string;
  /** By id, the newest copy sync wrote. */
  rows: Map<string, RowBase>;
  /** Whether the query was invalidated. */
  missed: boolean;
}

/** By query hash. */
const readsUnderWay = new Map<string, ReadUnderWay>();

/** Views the last catchup answered `opaque`: it names no frontier, and invalidates their queries at every connection. */
const opaqueViews = new Set<string>();

/** When what is on screen refetches after a start over, in epoch ms; null when none is due. */
let refetchDueAt: number | null = null;
let refetchTimer: ReturnType<typeof setTimeout> | undefined;

const opaqueKey = ({ organizationId, productType }: View) => `${organizationId}:${productType}`;
export const isOpaqueView = (view: View): boolean => opaqueViews.has(opaqueKey(view));
export const noteOpaqueView = (view: View): void => void opaqueViews.add(opaqueKey(view));
export const forgetOpaqueViews = (): void => opaqueViews.clear();

export const isRefetchDue = (): boolean => refetchDueAt !== null;
export const msUntilRefetch = (): number => Math.max(0, (refetchDueAt ?? 0) - Date.now());

// #endregion

// #region The cursor moves

/** Changes of a view between two sequence values, which compare only within one generation of the books. */
export interface ViewRange extends View, SeqRange {
  generation: number | null;
}

/** The range as announced now. */
export const rangeOf = (organizationId: string, productType: ProductEntityType, range: SeqRange): ViewRange => ({
  organizationId,
  productType,
  ...range,
  generation: syncStore.getState().generation,
});

interface RangeRows {
  rows: RowBase[];
  /** False when the range holds changes `rows` lacks. */
  complete: boolean;
}

/**
 * Writes the rows a range read answered and moves the cursor past them, in one step.
 * @returns The rows it wrote: none when another read passed the range; null when the range counts in no current record.
 */
export function applyRange(range: ViewRange, { rows, complete }: RangeRows, refetch: 'active' | 'none'): RowBase[] | null {
  const { generation, orgs } = syncStore.getState();
  // The books were rebuilt or the organization left while the range was read.
  if (range.generation !== generation || !orgs[range.organizationId]) return null;

  const cursor = cursorOf(range);
  if (cursor !== undefined && cursor >= range.untilSeq) return [];
  // At or before the cursor another read wrote the row, from an answer that may be newer.
  const unread = cursor === undefined ? rows : rows.filter((row) => (seqOf(row) ?? cursor + 1) > cursor);

  writeServerRows(range.productType, unread, range.organizationId);
  for (const read of readsOf(range)) {
    read.organizationId = range.organizationId;
    for (const row of unread) if (read.queryKey[1] === 'list' || read.queryKey[2] === row.id) read.rows.set(row.id, row);
  }

  // A view without a start stays without: only a catchup knows what came before this range.
  const next = cursor !== undefined || isOpaqueView(range) ? range.untilSeq : undefined;
  const startsPast = cursor !== undefined && cursor < range.afterSeq;
  if (!complete || startsPast) invalidateView(range, refetch, next);
  else if (next !== undefined) setCursor(range, next);
  return unread;
}

/** Invalidates every cached query of the view, and with `cursor` moves past changes nobody read. */
export function invalidateView(view: View, refetch: 'active' | 'none', cursor?: number): void {
  if (cursor !== undefined) setCursor(view, cursor);
  for (const read of readsOf(view)) read.missed = true;

  const { list, detail } = getEntityQueryKeys(view.productType);
  // A start over reads what is on screen at its own moment.
  const refetchType = refetchDueAt === null ? refetch : 'none';
  void queryClient.invalidateQueries({ queryKey: list.org(view.organizationId), refetchType });
  void queryClient.invalidateQueries({
    queryKey: detail.base,
    refetchType,
    predicate: ({ state }) => isRecord(state.data) && state.data.organizationId === view.organizationId,
  });
}

/**
 * Notes the user's roles, and invalidates every view of an organization whose cached queries were read under others:
 * no range read names the rows a role opened or closed.
 */
export function noteRoles(memberships: MembershipBase[]): void {
  for (const [organizationId, { roles: known }] of Object.entries(syncStore.getState().orgs)) {
    const held = memberships.filter((membership) => membership.organizationId === organizationId);
    const roles = held.map(({ channelId, role }) => `${channelId}:${role}`).sort();
    if (known?.join() === roles.join()) continue;
    setRoles(organizationId, roles);
    if (!known) continue;
    for (const productType of getRegisteredProductEntityTypes()) invalidateView({ organizationId, productType }, 'active');
  }
}

/** Takes a row this reader can no longer fetch out of every cached query of the view. */
export function dropRow(view: View, id: string): void {
  removeRow(view.productType, id, view.organizationId);
  for (const read of readsOf(view)) read.missed = true;
}

/** Empties each organization's record and invalidates every cached product query; the ones on screen refetch after `delayMs`. */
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

/** Beyond the route organization's, lists stay invalidated until the background fill or their opening reads them. */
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

/** A list key names its organization; a detail key does not, so each detail of the type counts. */
const readsOf = ({ organizationId, productType }: View): ReadUnderWay[] =>
  [...readsUnderWay.values()].filter(({ queryKey: [type, kind, id] }) => type === productType && (kind !== 'list' || id === organizationId));

/** Does to the query again what sync did to it while it was read. */
function repeatOnceRead(query: Query, productType: ProductEntityType, { rows, missed, startedAt, organizationId }: ReadUnderWay): void {
  // Past a miss the rows may be older than what the other queries were read with since.
  if (rows.size && !missed) {
    // A write of this tab that succeeded meanwhile stored a newer row than the range held.
    const own = rowIdsOfMutations(queryClient, productType, { predicate: (mutation) => succeededSince(mutation, startedAt) });
    writeServerRows(
      productType,
      [...rows.values()].filter(({ id }) => !own.has(id)),
      organizationId,
    );
  }
  if (missed) query.invalidate();
  // After the success this runs in, which has not settled the read yet.
  if (query.state.isInvalidated && !isRefetchDue()) {
    queueMicrotask(() => void queryClient.refetchQueries({ queryKey: query.queryKey, exact: true, type: 'active' }));
  }
}

// Runs inside the event that caches a read: no reader and no other write sees the answer without it.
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
    // A cancel puts back the state from before the read, without an invalidation since.
    else if (query.state.data !== undefined) query.invalidate();
  }
});

// #endregion
