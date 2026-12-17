// review:unreviewed

import { onlineManager } from '@tanstack/react-query';
import type { StreamChange } from 'sdk';
import type { ProductEntityType } from 'shared';
import { hashSpread } from 'shared/sync/spread-hash';
import { rateLimitWaitMs } from '~/lib/rate-limits';
import { patchEmbeddingHosts } from '~/query/lists/embedding-hosts';
import { hasEntityQueryKeys } from '~/query/lists/entity-query-registry';
import { queryClient } from '~/query/query-client';
import * as cacheOps from '~/query/sync/cache-ops';
import { getSyncTier, isPathOnScreen, type SyncTier } from '~/query/sync/on-screen';
import { applyRange, invalidateLane, type LaneRange, rangeOf } from '~/query/sync/sync-cursor';
import { emitRowsMissed, emitSyncedRows } from '~/query/sync/sync-events';
import { cursorOf, type Lane, syncStore } from '~/query/sync/sync-store';
import { sourceId } from '~/query/writes/stx';
import { getRouter } from '~/routes/-router-instance';

/** Spread window of a range that carries none from the server. */
const defaultSpreadWindowMs = 15_000;
/** Transient fetch errors retry with exponential backoff before falling back to invalidation. */
const maxFlushAttempts = 3;
const retryBaseMs = 2_000;

/** A range still to read. Its read starts at the lane's cursor, or at `afterSeq` while the lane has none. */
interface OwedRange extends LaneRange {
  tenantId: string | null;
  /** Product paths of the merged frames, organization first: the entry reads live while any path is on screen. */
  paths: Set<string>;
  dueAt: number;
  hasCreates: boolean;
  attempts: number;
  propagations: NonNullable<StreamChange['propagation']>[];
}

interface EnqueueInput extends Pick<OwedRange, 'productType' | 'organizationId' | 'tenantId' | 'afterSeq' | 'untilSeq' | 'hasCreates'> {
  /** The product path of the announced rows, organization first: the stream frame's `path`. */
  path: string;
  spreadWindow?: number | null;
  propagation?: StreamChange['propagation'];
}

/** The range each lane still has to read, by `groupOf`. */
const dirty = new Map<string, OwedRange>();
/** Running fetches per `groupOf` key: no range fetch of a group starts while the group has a fetch running. */
const busyGroups = new Map<string, number>();
let timer: ReturnType<typeof setTimeout> | null = null;
let listenersInstalled = false;

/** A range announced before the books were rebuilt stays apart from those announced since. */
const groupOf = ({ productType, organizationId, generation }: LaneRange | (Lane & Pick<LaneRange, 'generation'>)) =>
  `${generation}:${productType}:${organizationId}`;
const groupNow = (productType: ProductEntityType, organizationId: string) =>
  groupOf({ productType, organizationId, generation: syncStore.getState().generation });

/** This client's stable moment in a server spread window for one lane; 0 in a window of 0. */
export function spreadMoment(spreadKey: string, windowMs: number): number {
  return windowMs > 0 ? hashSpread(`${sourceId}:${spreadKey}`) % windowMs : 0;
}

function negotiatedDelay(tier: SyncTier, key: string, windowMs: number): number {
  return Math.min(Math.max(tier.min, spreadMoment(key, windowMs)), tier.max);
}

/** An entry reads on the fastest tier of its paths. */
function tierOf({ organizationId, paths }: Pick<OwedRange, 'organizationId' | 'paths'>): SyncTier {
  return [...paths].map((path) => getSyncTier(organizationId, path)).reduce((fastest, tier) => (tier.min < fastest.min ? tier : fastest));
}

/** Enqueue an announced seq range for lazy fetching, live when its rows are on screen. */
export function enqueueRange(input: EnqueueInput): void {
  const { productType, organizationId, tenantId, path, afterSeq, untilSeq, hasCreates, propagation } = input;
  if (!hasEntityQueryKeys(productType)) return;

  if (untilSeq <= (cursorOf(input) ?? 0)) return;

  const range = rangeOf(organizationId, productType, { afterSeq, untilSeq });
  const key = groupOf(range);
  const dueAt = Date.now() + negotiatedDelay(getSyncTier(organizationId, path), key, input.spreadWindow ?? defaultSpreadWindowMs);
  const entry: OwedRange = {
    ...range,
    tenantId,
    paths: new Set([path]),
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

/** Holds the hint until the pending range of its embedded product is fetched; false when no range is pending. */
export function attachPendingPropagation(
  productType: ProductEntityType,
  organizationId: string,
  propagation: NonNullable<StreamChange['propagation']>,
): boolean {
  const entry = dirty.get(groupNow(productType, organizationId));
  if (!entry) return false;
  entry.propagations.push(propagation);
  return true;
}

/** Flush every pending range now (browser tab hiding, tests). */
export function flushAllNow(): Promise<void> {
  for (const entry of dirty.values()) entry.dueAt = 0;
  return flushDue();
}

/**
 * Reads in a single attempt, beside a running read of its group.
 * A spent read rate limit leaves the lane queued: a read held that long outlasts the catchup.
 */
export async function flushLaneNow(productType: ProductEntityType, organizationId: string): Promise<'ok' | 'fallback' | 'requeued' | 'none'> {
  const key = groupNow(productType, organizationId);
  const entry = dirty.get(key);
  if (!entry) return 'none';
  if (rateLimitWaitMs(0)) return 'requeued';
  dirty.delete(key);
  return alone(key, () => flushGroup({ ...entry, attempts: maxFlushAttempts - 1 }));
}

/** No other range fetch of the group starts while `read` runs: changes announced meanwhile join one next fetch. */
async function alone<T>(group: string, read: () => Promise<T>): Promise<T> {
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

/** Drops the ranges still to read, for tests. */
export function resetFetchPrioritizer(): void {
  dirty.clear();
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
}

/** When an entry may read: its tier's due time, and never offline or while its group reads. */
function readableAt(entry: OwedRange): number {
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
  const due: OwedRange[] = [];
  for (const [key, entry] of dirty) {
    if (readableAt(entry) > now) continue;
    // In-flight ranges leave `dirty`; changes that arrive meanwhile wait in `dirty` for the next read.
    dirty.delete(key);
    due.push(entry);
  }
  await Promise.all(due.map((entry) => alone(groupOf(entry), () => flushGroup(entry))));
  armTimer();
}

/** Reads one pending range of the whole organization and settles it; writing routes each row to its home list. */
async function flushGroup(pending: OwedRange): Promise<'ok' | 'fallback' | 'requeued'> {
  const { productType, organizationId, tenantId, untilSeq, propagations, generation } = pending;
  // The books were rebuilt while the range waited: its queries are invalidated, and `applyRange` would refuse the answer.
  if (generation !== syncStore.getState().generation) return 'fallback';

  const propagate = () => {
    for (const propagation of propagations) patchEmbeddingHosts(propagation);
  };

  // A read that waited behind another starts where that one ended, and a range the cursor passed reads nothing.
  const range = { ...pending, afterSeq: cursorOf(pending) ?? pending.afterSeq };
  if (untilSeq <= range.afterSeq) {
    propagate();
    return 'ok';
  }

  const answer = await cacheOps.fetchRange(range, tenantId);
  if (answer.status === 'error' && pending.attempts + 1 < maxFlushAttempts) {
    requeue({ ...range, attempts: pending.attempts + 1 }, retryBaseMs * 2 ** pending.attempts);
    return 'requeued';
  }

  const written = applyRange(range, answer, refetchOf(range));
  if (!written) return 'fallback';

  // The org id is the fallback home for rows without ancestor ids.
  if (answer.status === 'ok') emitSyncedRows({ productType, organizationId, rows: written });
  if (!answer.complete && range.hasCreates) emitRowsMissed({ productTypes: [productType] });

  // Propagate after the source data settled.
  propagate();
  return answer.complete ? 'ok' : 'fallback';
}

const refetchOf = ({ organizationId, paths }: { organizationId: string; paths: Iterable<string> }) =>
  [...paths].some((path) => isPathOnScreen(organizationId, path)) ? 'active' : 'none';

/** For rows the client cannot fetch one by one: a refetch recovers their lists, at once when on screen. */
export function invalidateUndelivered(productType: ProductEntityType, organizationId: string, paths: Iterable<string>, hasCreates: boolean): void {
  invalidateLane({ productType, organizationId }, refetchOf({ organizationId, paths }));
  if (hasCreates) emitRowsMissed({ productTypes: [productType] });
}

function requeue(entry: OwedRange, delayMs: number): void {
  const key = groupOf(entry);
  const existing = dirty.get(key);
  // A newer change re-enqueued this group mid-flight: merge this range back into it.
  if (existing) mergeRange(existing, entry);
  else dirty.set(key, { ...entry, dueAt: Date.now() + delayMs });
  armTimer();
}

/** Widens a pending entry by another range of its group; the pending entry keeps its own due time. */
function mergeRange(into: OwedRange, from: Pick<OwedRange, 'tenantId' | 'paths' | 'afterSeq' | 'untilSeq' | 'hasCreates' | 'propagations'>): void {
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

  // Top up every lane before a hidden browser tab may go offline; a tab shown again reads its lanes on screen at once.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) void flushAllNow();
    else promoteOnScreen();
  });

  onlineManager.subscribe((online) => {
    if (online) armTimer();
  });

  // A mounting list promotes its lane: route loads miss panels opened without navigation and changes just before mount.
  queryClient.getQueryCache().subscribe((event) => {
    if (event.type === 'observerAdded' && dirty.size > 0) promoteOnScreen();
  });

  // Navigation flushes pending lanes and route context promotes org-level lanes.
  getRouter().subscribe('onLoad', promoteOnScreen);
}
