import { onlineManager } from '@tanstack/react-query';
import type { StreamChange } from 'sdk';
import type { ProductEntityType } from 'shared';
import { hashSpread } from 'shared/sync/spread-hash';
import { msUntilBudget } from '~/lib/reported-budgets';
import { getEntityQueryKeys, hasEntityQueryKeys } from '~/query/basic/entity-query-registry';
import { sourceId } from '~/query/offline/hlc';
import { queryClient } from '~/query/query-client';
import * as cacheOps from '~/query/realtime/cache-ops';
import { propagateEmbeddings } from '~/query/realtime/propagation';
import { publishRowsMissed, publishSyncedRows } from '~/query/realtime/sync-events';
import { getSyncTier, isViewingPath, type SyncTier } from '~/query/realtime/sync-priority';
import { syncStore } from '~/query/realtime/sync-store';
import { getRouter } from '~/routes/-router-instance';

/** Spread window of a range that carries none from the server, such as a catchup gap. */
const defaultSpreadWindowMs = 15_000;
/** Transient fetch errors retry with exponential backoff before falling back to invalidation. */
const maxFlushAttempts = 3;
const retryBaseMs = 2_000;

interface DirtyEntry {
  productType: ProductEntityType;
  organizationId: string;
  tenantId: string | null;
  /** The product paths of the frames merged into the entry, organization first: the entry reads live while one is on screen. */
  paths: Set<string>;
  afterSeq: number;
  untilSeq: number;
  dueAt: number;
  hasCreates: boolean;
  attempts: number;
  propagations: NonNullable<StreamChange['propagation']>[];
}

type EnqueueInput = Pick<DirtyEntry, 'productType' | 'organizationId' | 'tenantId' | 'afterSeq' | 'untilSeq' | 'hasCreates'> & {
  /** The product path of the announced rows, organization first: the stream frame's `path`. */
  path: string;
  spreadWindow?: number | null;
  propagation?: StreamChange['propagation'];
};

/** The pending range of each product type and organization, by `groupOf`. */
const dirty = new Map<string, DirtyEntry>();
/** Reads running per product type and organization, by `groupOf`: no range read of a group starts while it has one. */
const busyGroups = new Map<string, number>();
let timer: ReturnType<typeof setTimeout> | null = null;
let listenersInstalled = false;

const groupOf = ({ productType, organizationId }: Pick<DirtyEntry, 'productType' | 'organizationId'>) => `${productType}:${organizationId}`;

/** This client's stable slot in a server spread window for one scope; 0 in a window of 0. */
export function spreadSlot(scopeKey: string, windowMs: number): number {
  return windowMs > 0 ? hashSpread(`${sourceId}:${scopeKey}`) % windowMs : 0;
}

/** The negotiated delay: client tier bounds the server-spread slot. */
function negotiatedDelay(tier: SyncTier, key: string, windowMs: number): number {
  return Math.min(Math.max(tier.min, spreadSlot(key, windowMs)), tier.max);
}

/** An entry reads on the fastest tier of its paths. */
function tierOf({ organizationId, paths }: Pick<DirtyEntry, 'organizationId' | 'paths'>): SyncTier {
  return [...paths].map((path) => getSyncTier(organizationId, path)).reduce((fastest, tier) => (tier.min < fastest.min ? tier : fastest));
}

/** Enqueue an announced seq range for lazy fetching, live when its rows are on screen. */
export function enqueueRange(input: EnqueueInput): void {
  const { productType, organizationId, tenantId, path, afterSeq, untilSeq, hasCreates, propagation } = input;
  if (!hasEntityQueryKeys(productType)) return;

  const caughtUp = syncStore.getState().getOrgSeq(organizationId, productType);
  if (untilSeq <= caughtUp) return;

  // Anchoring after the caught-up position heals missed-change gaps and trims already-ingested overlap; with no baseline, trust the change's own range.
  const anchoredAfter = caughtUp > 0 ? caughtUp : afterSeq;

  const key = groupOf(input);
  const dueAt = Date.now() + negotiatedDelay(getSyncTier(organizationId, path), key, input.spreadWindow ?? defaultSpreadWindowMs);
  const entry: DirtyEntry = {
    productType,
    organizationId,
    tenantId,
    paths: new Set([path]),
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
    // More news never postpones.
    existing.dueAt = Math.min(existing.dueAt, dueAt);
  } else {
    dirty.set(key, entry);
  }

  installListeners();
  armTimer();
}

/** Attach a catchup propagation hint to the pending org range of the hint's embedded product, so it runs after the fetch that ingests the fresh embedded rows. False when nothing is pending for that scope; the caller then propagates at once. */
export function attachPendingPropagation(
  productType: ProductEntityType,
  organizationId: string,
  propagation: NonNullable<StreamChange['propagation']>,
): boolean {
  const entry = dirty.get(groupOf({ productType, organizationId }));
  if (!entry) return false;
  entry.propagations.push(propagation);
  return true;
}

/** Flush every pending range now (tab hiding, tests). */
export function flushAllNow(): Promise<void> {
  for (const entry of dirty.values()) entry.dueAt = 0;
  return flushDue();
}

/**
 * Flush one foreground catchup view; a single failed attempt invalidates and advances. It reads beside a running read of
 * its group, and leaves the view queued while the read budget is spent: a read held that long outlasts the catchup.
 */
export async function flushViewNow(productType: ProductEntityType, organizationId: string): Promise<'ok' | 'fallback' | 'requeued' | 'none'> {
  const key = groupOf({ productType, organizationId });
  const entry = dirty.get(key);
  if (!entry) return 'none';
  if (msUntilBudget('read', 0)) return 'requeued';
  dirty.delete(key);
  return excludingRangeReads(productType, organizationId, () => flushGroup({ ...entry, attempts: maxFlushAttempts - 1 }));
}

/** Runs `read` while no range read of its product type and organization starts: one read at a time keeps their patches in order. */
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

/** Clear all pending work. Called when a catchup reset the cursors: the pending ranges name positions of another history. */
export function resetFetchPrioritizer(): void {
  dirty.clear();
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
}

/** When an entry may read: its tier's due time, and never offline or while its group reads. */
function readableAt(entry: DirtyEntry): number {
  return !onlineManager.isOnline() || busyGroups.has(groupOf(entry)) ? Number.POSITIVE_INFINITY : entry.dueAt;
}

function armTimer(): void {
  const now = Date.now();
  let earliest = Number.POSITIVE_INFINITY;
  for (const entry of dirty.values()) earliest = Math.min(earliest, readableAt(entry));
  // Nothing reads offline or before its group's read ends: a timeout past 2^31-1 ms would fire at once.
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
  const due: DirtyEntry[] = [];
  for (const [key, entry] of dirty) {
    if (readableAt(entry) > now) continue;
    // In-flight ranges leave the map; changes that arrive meanwhile wait there for the next read.
    dirty.delete(key);
    due.push(entry);
  }
  await Promise.all(due.map((entry) => excludingRangeReads(entry.productType, entry.organizationId, () => flushGroup(entry))));
  armTimer();
}

/** Reads one pending range of the whole organization, rows routing to their home lists during patching, and settles it. */
async function flushGroup(pending: DirtyEntry): Promise<'ok' | 'fallback' | 'requeued'> {
  const { productType, organizationId, tenantId, untilSeq } = pending;

  // A read that waited behind another starts where that one ended, and a range the cursor passed reads nothing.
  const cursor = syncStore.getState().getOrgSeq(organizationId, productType);
  if (untilSeq <= cursor) {
    for (const propagation of pending.propagations) propagateEmbeddings(propagation);
    return 'ok';
  }
  const entry = { ...pending, afterSeq: cursor > 0 ? cursor : pending.afterSeq };

  const keys = getEntityQueryKeys(productType);
  const result = await cacheOps.fetchRangeAndPatch(productType, organizationId, tenantId, { afterSeq: entry.afterSeq, untilSeq }, keys);

  if (result.status === 'error' && entry.attempts + 1 < maxFlushAttempts) {
    requeue({ ...entry, attempts: entry.attempts + 1 }, retryBaseMs * 2 ** entry.attempts);
    return 'requeued';
  }

  // The cursor moves to the range's end, also past a range not delivered whole: its refetch mark recovers it, and no later catchup fetches it again.
  syncStore.getState().setOrgSeq(organizationId, productType, untilSeq);

  // The org id is the fallback home for rows without ancestor ids.
  if (result.status === 'ok') publishSyncedRows({ productType, organizationId, rows: result.items });

  // Overflow, unsupported, exhausted retries, or fewer rows than announced: a row changed again since, one this reader may not read, or one deleted with its channel.
  const undelivered = result.status !== 'ok' || result.reachedSeq < untilSeq;
  if (undelivered) invalidateUndelivered(productType, organizationId, entry.paths, entry.hasCreates);

  // Propagate after source data settled (fresh rows on ok, invalidated list otherwise).
  for (const propagation of entry.propagations) propagateEmbeddings(propagation);

  return undelivered ? 'fallback' : 'ok';
}

/**
 * Rows of a scope the client cannot fetch one by one: the refetch mark recovers its lists, at once on screen, else when
 * opened or read by the background fill. With `hasCreates`, a create may be among them and what counts synced rows recounts.
 */
export function invalidateUndelivered(productType: ProductEntityType, organizationId: string, paths: Iterable<string>, hasCreates: boolean): void {
  const anyViewing = [...paths].some((path) => isViewingPath(organizationId, path));
  cacheOps.invalidateEntityListForOrg(getEntityQueryKeys(productType), organizationId, anyViewing ? 'active' : 'none');
  if (hasCreates) publishRowsMissed({ productTypes: [productType] });
}

function requeue(entry: DirtyEntry, delayMs: number): void {
  const key = groupOf(entry);
  const existing = dirty.get(key);
  // A newer change re-enqueued this group mid-flight: merge this range back into it.
  if (existing) mergeRange(existing, entry);
  else dirty.set(key, { ...entry, dueAt: Date.now() + delayMs });
  armTimer();
}

/** Widens a pending entry by another range of its group; the pending entry keeps its own due time. */
function mergeRange(into: DirtyEntry, from: Pick<DirtyEntry, 'tenantId' | 'paths' | 'afterSeq' | 'untilSeq' | 'hasCreates' | 'propagations'>): void {
  into.tenantId ??= from.tenantId;
  for (const path of from.paths) into.paths.add(path);
  into.afterSeq = Math.min(into.afterSeq, from.afterSeq);
  into.untilSeq = Math.max(into.untilSeq, from.untilSeq);
  into.hasCreates ||= from.hasCreates;
  into.propagations.push(...from.propagations);
}

/** Flush the pending ranges whose rows came on screen. */
function promoteOnScreen(): void {
  const now = Date.now();
  let changed = false;
  for (const entry of dirty.values()) {
    if (now < entry.dueAt && tierOf(entry).min === 0) {
      entry.dueAt = now;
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
    else promoteOnScreen();
  });

  // Back online: retry what accumulated while offline.
  onlineManager.subscribe((online) => {
    if (online) armTimer();
  });

  // A mounting view puts its pending scope on the live tier; this also covers panels opened without navigation and changes that arrive just before mount.
  queryClient.getQueryCache().subscribe((event) => {
    if (event.type === 'observerAdded' && dirty.size > 0) promoteOnScreen();
  });

  // Navigation flushes pending scopes and route context promotes org-level scopes.
  getRouter().subscribe('onLoad', promoteOnScreen);
}
