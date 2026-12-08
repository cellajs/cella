import { onlineManager } from '@tanstack/react-query';
import type { StreamChange } from 'sdk';
import { type ProductEntityType, pathSegments } from 'shared';
import { hashSpread } from 'shared/sync/spread-hash';
import { isRateLimited } from '~/lib/api';
import { msUntilBudget } from '~/lib/reported-budgets';
import { invalidateUnseenCounts } from '~/modules/seen/query';
import { getEntityQueryKeys, hasEntityQueryKeys } from '~/query/basic/entity-query-registry';
import { productTypeOf } from '~/query/cache-migration';
import { sourceId } from '~/query/offline/hlc';
import { queryClient } from '~/query/query-client';
import * as cacheOps from '~/query/realtime/cache-ops';
import { propagateEmbeddings } from '~/query/realtime/propagation';
import { publishSyncedRows } from '~/query/realtime/sync-events';
import { getSyncTier, isViewingChannel, type SyncTier, tierBackground } from '~/query/realtime/sync-priority';
import { syncStore } from '~/query/realtime/sync-store';
import { getRouter } from '~/routes/-router-instance';

/** Spread window of a range that carries none from the server. */
const defaultSpreadWindowMs = 15_000;
/** Transient fetch errors retry with exponential backoff before falling back to invalidation. */
const maxFlushAttempts = 3;
const retryBaseMs = 2_000;
/** Re-check delay while offline; catchup reconciles on reconnect. */
const offlineRecheckMs = 5_000;

interface DirtyEntry {
  productType: ProductEntityType;
  organizationId: string;
  tenantId: string | null;
  channelId: string | null;
  /** The product path of the announced rows, organization first: the stream frame's `path`. */
  path: string;
  afterSeq: number;
  untilSeq: number;
  dueAt: number;
  hasCreates: boolean;
  attempts: number;
  propagations: NonNullable<StreamChange['propagation']>[];
}

type EnqueueInput = Pick<
  DirtyEntry,
  'productType' | 'organizationId' | 'tenantId' | 'channelId' | 'path' | 'afterSeq' | 'untilSeq' | 'hasCreates'
> & {
  spreadWindow?: number | null;
  propagation?: StreamChange['propagation'];
};

const dirty = new Map<string, DirtyEntry>();
/** Running reads per `groupOf` key: no range read of a group starts while the group has a read running. */
const busyGroups = new Map<string, number>();
let timer: ReturnType<typeof setTimeout> | null = null;
let holdTimer: ReturnType<typeof setTimeout> | null = null;
let listenersInstalled = false;

const entryKey = (productType: ProductEntityType, organizationId: string, channelId: string | null) =>
  `${productType}:${channelId ?? organizationId}`;
const groupOf = ({ productType, organizationId }: Pick<DirtyEntry, 'productType' | 'organizationId'>) => `${productType}:${organizationId}`;

/** This client's stable slot in a server spread window for one scope. */
export function spreadSlot(scopeKey: string, windowMs: number): number {
  return windowMs > 0 ? hashSpread(`${sourceId}:${scopeKey}`) % windowMs : 0;
}

function negotiatedDelay(tier: SyncTier, channelViewKey: string, windowMs: number): number {
  return Math.min(Math.max(tier.min, spreadSlot(channelViewKey, windowMs)), tier.max);
}

/** A muted or hidden scope's range waits until the scope is opened. */
export function enqueueRange(input: EnqueueInput): void {
  enqueueWithTier(input, getSyncTier(input.organizationId, input.channelId));
}

/** Muted views read on the background tier: their persisted caches converge too. */
export function enqueueCatchupRange(input: EnqueueInput): void {
  const tier = getSyncTier(input.organizationId, input.channelId);
  enqueueWithTier(input, tier.min === Number.POSITIVE_INFINITY ? tierBackground : tier);
}

function enqueueWithTier(input: EnqueueInput, tier: SyncTier): void {
  const { productType, organizationId, tenantId, channelId, path, afterSeq, untilSeq, hasCreates, propagation } = input;
  if (!hasEntityQueryKeys(productType)) return;

  const caughtUp = syncStore.getState().getScopeSeq(organizationId, channelId, productType);
  if (untilSeq <= caughtUp) return;

  // Anchoring after the caught-up position heals missed-change gaps and trims already-ingested overlap.
  const anchoredAfter = caughtUp > 0 ? caughtUp : afterSeq;

  const key = entryKey(productType, organizationId, channelId);
  // The on-open tier gives an infinite delay: the entry waits for `promoteLiveChannels`.
  const dueAt = Date.now() + negotiatedDelay(tier, key, input.spreadWindow ?? defaultSpreadWindowMs);
  const entry: DirtyEntry = {
    productType,
    organizationId,
    tenantId,
    channelId,
    path,
    afterSeq: anchoredAfter,
    untilSeq,
    dueAt,
    hasCreates,
    attempts: 0,
    propagations: propagation ? [propagation] : [],
  };

  const existing = dirty.get(key);
  if (existing) {
    mergeRange(existing, entry);
    existing.path = entry.path;
    // More news never postpones.
    existing.dueAt = Math.min(existing.dueAt, dueAt);
  } else {
    dirty.set(key, entry);
  }

  installListeners();
  armTimer();
}

/** The hint runs after the fetch of the fresh embedded rows; false when no org range is pending. */
export function attachPendingPropagation(
  productType: ProductEntityType,
  organizationId: string,
  propagation: NonNullable<StreamChange['propagation']>,
): boolean {
  const entry = dirty.get(entryKey(productType, organizationId, null));
  if (!entry) return false;
  entry.propagations.push(propagation);
  return true;
}

/** Flushes every dirty scope now, except those waiting to be opened. */
export function flushAllNow(): Promise<void> {
  for (const entry of dirty.values()) if (entry.dueAt !== Number.POSITIVE_INFINITY) entry.dueAt = 0;
  return flushDue();
}

/** Flushes a foreground catchup view before mutation replay; a single failed attempt invalidates and advances. */
export async function flushChannelViewNow(
  productType: ProductEntityType,
  organizationId: string,
  channelId: string | null,
): Promise<'ok' | 'fallback' | 'requeued' | 'none'> {
  const key = entryKey(productType, organizationId, channelId);
  const entry = dirty.get(key);
  if (!entry) return 'none';
  if (msUntilBudget('read', 0)) return 'requeued';
  dirty.delete(key);
  return excludingRangeReads(productType, organizationId, () => flushGroup([{ ...entry, attempts: maxFlushAttempts - 1 }]));
}

/** No range read of the group starts while `read` runs: one read at a time keeps their patches in order. */
export async function excludingRangeReads<T>(productType: ProductEntityType, organizationId: string, read: () => Promise<T>): Promise<T> {
  const group = groupOf({ productType, organizationId });
  busyGroups.set(group, (busyGroups.get(group) ?? 0) + 1);
  try {
    return await read();
  } finally {
    const left = (busyGroups.get(group) ?? 1) - 1;
    if (left) busyGroups.set(group, left);
    else busyGroups.delete(group);
    armTimer();
  }
}

/** Once a catchup resets the cursors, pending ranges name positions of another history. */
export function resetFetchPrioritizer(): void {
  dirty.clear();
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
}

function readableAt(entry: DirtyEntry, now: number): number {
  if (busyGroups.has(groupOf(entry))) return Number.POSITIVE_INFINITY;
  // The budget is one per user: a refused read holds every group.
  const heldMs = msUntilBudget('read', 0);
  return heldMs ? Math.max(entry.dueAt, now + heldMs) : entry.dueAt;
}

function armTimer(): void {
  const now = Date.now();
  let earliest = Number.POSITIVE_INFINITY;
  for (const entry of dirty.values()) earliest = Math.min(earliest, readableAt(entry, now));
  // No entry is due until an open or a group's read end: a timeout past 2^31-1 ms would fire at once.
  if (earliest === Number.POSITIVE_INFINITY) return;

  const delay = Math.max(0, earliest - now);
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    void flushDue();
  }, delay);
}

async function flushDue(): Promise<void> {
  const now = Date.now();
  // All due channels of one group share one bounded fetch; patching routes rows to their home lists.
  const groups = new Map<string, DirtyEntry[]>();
  for (const [key, entry] of dirty) {
    if (readableAt(entry, now) > now) continue;
    // In-flight ranges leave `dirty`; changes that arrive meanwhile wait in `dirty` for the next read.
    dirty.delete(key);
    const group = groups.get(groupOf(entry));
    if (group) group.push(entry);
    else groups.set(groupOf(entry), [entry]);
  }
  await Promise.all(
    [...groups.values()].map((entries) => excludingRangeReads(entries[0].productType, entries[0].organizationId, () => flushGroup(entries))),
  );
  armTimer();
}

/** Deepest channel all due paths share; undefined when only the organization covers them. */
function coveringChannelId(entries: DirtyEntry[]): string | undefined {
  let common = pathSegments(entries[0].path);
  for (const { path } of entries.slice(1)) {
    const segments = pathSegments(path);
    let i = 0;
    while (i < common.length && common[i] === segments[i]) i++;
    common = common.slice(0, i);
  }
  // The first segment is the organization, whose read is not narrowed.
  return common.length > 1 ? common.at(-1) : undefined;
}

async function flushGroup(due: DirtyEntry[]): Promise<'ok' | 'fallback' | 'requeued'> {
  const { productType, organizationId } = due[0];
  const tenantId = due.find((entry) => entry.tenantId)?.tenantId ?? null;

  if (!onlineManager.isOnline()) {
    for (const entry of due) requeue(entry, offlineRecheckMs);
    return 'requeued';
  }

  // A read that waited for its group starts at the current cursor; an entry the cursor passed reads nothing.
  const entries: DirtyEntry[] = [];
  for (const entry of due) {
    const caughtUp = syncStore.getState().getScopeSeq(organizationId, entry.channelId, productType);
    if (entry.untilSeq > caughtUp) entries.push({ ...entry, afterSeq: caughtUp > 0 ? caughtUp : entry.afterSeq });
    else for (const propagation of entry.propagations) propagateEmbeddings(propagation);
  }
  if (!entries.length) return 'ok';

  const afterSeq = Math.min(...entries.map((entry) => entry.afterSeq));
  const untilSeq = Math.max(...entries.map((entry) => entry.untilSeq));
  const keys = getEntityQueryKeys(productType);
  const channelId = coveringChannelId(entries);
  const result = await cacheOps.fetchRangeAndPatch(productType, organizationId, tenantId, { afterSeq, untilSeq }, keys, channelId);

  // A refusal counts no attempt and marks no list: the range keeps its cursor and reads once the budget has reads left.
  if (result.status === 'limited') {
    for (const entry of entries) requeue(entry, 0);
    refetchRefusedAfterHold();
    return 'requeued';
  }

  if (result.status === 'error' && entries.some((entry) => entry.attempts + 1 < maxFlushAttempts)) {
    for (const entry of entries) requeue({ ...entry, attempts: entry.attempts + 1 }, retryBaseMs * 2 ** entry.attempts);
    return 'requeued';
  }

  // Cursors advance even past a range not delivered whole: the refetch mark recovers its rows.
  // No later catchup fetches that range again.
  for (const entry of entries) syncStore.getState().setScopeSeq(organizationId, entry.channelId, productType, untilSeq);

  // The org id is the fallback home for rows without ancestor ids.
  if (result.status === 'ok') publishSyncedRows({ productType, organizationId, rows: result.items });

  // A failed read, or fewer rows than announced: a row changed again, is unreadable here, or left with its channel.
  const undelivered = result.status !== 'ok' || result.reachedSeq < untilSeq;
  if (undelivered) {
    invalidateUndelivered(
      productType,
      organizationId,
      entries.map((entry) => entry.channelId),
      entries.some((entry) => entry.hasCreates),
    );
  }

  // Propagate after the source data settled.
  for (const entry of entries) {
    for (const propagation of entry.propagations) propagateEmbeddings(propagation);
  }

  return undelivered ? 'fallback' : 'ok';
}

/** For rows the client cannot fetch one by one: lists on screen refetch at once, the others when opened. */
export function invalidateUndelivered(
  productType: ProductEntityType,
  organizationId: string,
  channelIds: (string | null)[],
  recountUnseen: boolean,
): void {
  const anyViewing = channelIds.some((channelId) => isViewingChannel(organizationId, channelId));
  cacheOps.invalidateEntityListForOrg(getEntityQueryKeys(productType), organizationId, anyViewing ? 'active' : 'none');
  if (recountUnseen) invalidateUnseenCounts(productType);
}

/** Refetches the product queries on screen that a rate limit refused, once the read budget has reads left. */
export function refetchRefusedAfterHold(): void {
  if (holdTimer) clearTimeout(holdTimer);
  holdTimer = setTimeout(
    () => {
      holdTimer = null;
      if (msUntilBudget('read', 0)) refetchRefusedAfterHold();
      else
        void queryClient.refetchQueries({
          type: 'active',
          predicate: ({ queryKey, state }) => productTypeOf(queryKey) !== undefined && isRateLimited(state.error),
        });
    },
    msUntilBudget('read', 0),
  );
}

function requeue(entry: DirtyEntry, delayMs: number): void {
  const key = entryKey(entry.productType, entry.organizationId, entry.channelId);
  const existing = dirty.get(key);
  // A newer change re-enqueued this channel view mid-flight.
  if (existing) mergeRange(existing, entry);
  else dirty.set(key, { ...entry, dueAt: Date.now() + delayMs });
  armTimer();
}

/** The pending entry keeps its own due time. */
function mergeRange(into: DirtyEntry, from: Pick<DirtyEntry, 'afterSeq' | 'untilSeq' | 'hasCreates' | 'propagations'>): void {
  into.afterSeq = Math.min(into.afterSeq, from.afterSeq);
  into.untilSeq = Math.max(into.untilSeq, from.untilSeq);
  into.hasCreates ||= from.hasCreates;
  into.propagations.push(...from.propagations);
}

/** Flushes scopes moved to the live tier; a scope that waited to be opened also reads on the background tier. */
function promoteLiveChannels(): void {
  const now = Date.now();
  let changed = false;
  for (const entry of dirty.values()) {
    const { min } = getSyncTier(entry.organizationId, entry.channelId);
    if (now + min < entry.dueAt && (min === 0 || entry.dueAt === Number.POSITIVE_INFINITY)) {
      entry.dueAt = now + min;
      changed = true;
    }
  }
  if (changed) void flushDue();
}

function installListeners(): void {
  if (listenersInstalled || typeof document === 'undefined') return;
  listenersInstalled = true;

  // Top up every scope before a hidden tab may go offline; a tab shown again reads its viewed scopes at once.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) void flushAllNow();
    else promoteLiveChannels();
  });

  onlineManager.subscribe((online) => {
    if (online) armTimer();
  });

  // A mounting view promotes its scope: this covers panels opened without navigation and changes just before mount.
  queryClient.getQueryCache().subscribe((event) => {
    if (event.type === 'observerAdded' && dirty.size > 0) promoteLiveChannels();
  });

  // Route context promotes org-level scopes on navigation.
  getRouter().subscribe('onLoad', promoteLiveChannels);
}
