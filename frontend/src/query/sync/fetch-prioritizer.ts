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

// Default jitter window when the server omits one.
const defaultJitterWindowMs = 15_000;
// Max retries for transient fetch errors before falling back to invalidation.
const maxFlushAttempts = 3;
const retryBaseMs = 2_000;

interface OwedRange extends LaneRange {
  tenantId: string | null;
  /** Product paths from merged frames (organization first); fetched live if any path is on screen. */
  paths: Set<string>;
  dueAt: number;
  hasCreates: boolean;
  attempts: number;
  propagations: NonNullable<StreamChange['propagation']>[];
}

interface EnqueueInput extends Pick<OwedRange, 'productType' | 'organizationId' | 'tenantId' | 'afterSeq' | 'untilSeq' | 'hasCreates'> {
  /** Stream frame product path, organization id first. */
  path: string;
  jitterWindow?: number | null;
  propagation?: StreamChange['propagation'];
}

// Pending ranges keyed by `groupOf`.
const dirty = new Map<string, OwedRange>();
// In-flight fetch counts per group; prevents concurrent range fetches for the same lane.
const busyGroups = new Map<string, number>();
let timer: ReturnType<typeof setTimeout> | null = null;
let listenersInstalled = false;

// Includes generation so ranges from before a sync counter reset stay separate.
const groupOf = ({ productType, organizationId, generation }: LaneRange | (Lane & Pick<LaneRange, 'generation'>)) =>
  `${generation}:${productType}:${organizationId}`;
const groupNow = (productType: ProductEntityType, organizationId: string) =>
  groupOf({ productType, organizationId, generation: syncStore.getState().generation });

/** Deterministic offset within a server jitter window for one client and lane (0 when `windowMs <= 0`). */
export function spreadMoment(spreadKey: string, windowMs: number): number {
  return windowMs > 0 ? hashSpread(`${sourceId}:${spreadKey}`) % windowMs : 0;
}

function negotiatedDelay(tier: SyncTier, key: string, windowMs: number): number {
  return Math.min(Math.max(tier.min, spreadMoment(key, windowMs)), tier.max);
}

function tierOf({ organizationId, paths }: Pick<OwedRange, 'organizationId' | 'paths'>): SyncTier {
  return [...paths].map((path) => getSyncTier(organizationId, path)).reduce((fastest, tier) => (tier.min < fastest.min ? tier : fastest));
}

/** Enqueues an announced seq range for prioritized fetching (live when on screen). */
export function enqueueRange(input: EnqueueInput): void {
  const { productType, organizationId, tenantId, path, afterSeq, untilSeq, hasCreates, propagation } = input;
  if (!hasEntityQueryKeys(productType)) return;

  if (untilSeq <= (cursorOf(input) ?? 0)) return;

  const range = rangeOf(organizationId, productType, { afterSeq, untilSeq });
  const key = groupOf(range);
  const dueAt = Date.now() + negotiatedDelay(getSyncTier(organizationId, path), key, input.jitterWindow ?? defaultJitterWindowMs);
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
    // Newer announcements never postpone an earlier due time.
    existing.dueAt = Math.min(existing.dueAt, dueAt);
  } else {
    dirty.set(key, entry);
  }

  installListeners();
  armTimer();
}

/** Attaches a propagation hint to a pending range fetch; returns false if no range is queued. */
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

/** Flushes all pending ranges immediately (on tab hide or in tests). */
export function flushAllNow(): Promise<void> {
  for (const entry of dirty.values()) entry.dueAt = 0;
  return flushDue();
}

/** Flushes one lane in a single attempt; returns `'requeued'` if the read rate limit is exhausted. */
export async function flushLaneNow(productType: ProductEntityType, organizationId: string): Promise<'ok' | 'fallback' | 'requeued' | 'none'> {
  const key = groupNow(productType, organizationId);
  const entry = dirty.get(key);
  if (!entry) return 'none';
  if (rateLimitWaitMs(0)) return 'requeued';
  dirty.delete(key);
  return alone(key, () => flushGroup({ ...entry, attempts: maxFlushAttempts - 1 }));
}

// Serializes fetches per group so changes arriving mid-flight coalesce into the next fetch.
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

/** Clears all pending ranges and timers (tests). */
export function resetFetchPrioritizer(): void {
  dirty.clear();
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
}

function readableAt(entry: OwedRange): number {
  return !onlineManager.isOnline() || busyGroups.has(groupOf(entry)) ? Number.POSITIVE_INFINITY : entry.dueAt;
}

function armTimer(): void {
  const now = Date.now();
  let earliest = Number.POSITIVE_INFINITY;
  for (const entry of dirty.values()) earliest = Math.min(earliest, readableAt(entry));
  // Guard against `Infinity`, which overflows setTimeout's 32-bit delay and fires immediately.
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
    // Remove before awaiting so changes arriving mid-flight accumulate in `dirty` for the next pass.
    dirty.delete(key);
    due.push(entry);
  }
  await Promise.all(due.map((entry) => alone(groupOf(entry), () => flushGroup(entry))));
  armTimer();
}

async function flushGroup(pending: OwedRange): Promise<'ok' | 'fallback' | 'requeued'> {
  const { productType, organizationId, tenantId, untilSeq, propagations, generation } = pending;
  // Sync counters were reset while queued; `applyRange` would reject the response.
  if (generation !== syncStore.getState().generation) return 'fallback';

  const propagate = () => {
    for (const propagation of propagations) patchEmbeddingHosts(propagation);
  };

  // Advance `afterSeq` to the latest cursor and skip if already covered.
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

  if (answer.status === 'ok') emitSyncedRows({ productType, organizationId, rows: written });
  if (!answer.complete && range.hasCreates) emitRowsMissed({ productTypes: [productType] });

  propagate();
  return answer.complete ? 'ok' : 'fallback';
}

const refetchOf = ({ organizationId, paths }: { organizationId: string; paths: Iterable<string> }) =>
  [...paths].some((path) => isPathOnScreen(organizationId, path)) ? 'active' : 'none';

/** Invalidates a lane when rows cannot be range-fetched; refetches immediately if on screen. */
export function invalidateUndelivered(productType: ProductEntityType, organizationId: string, path: string, hasCreates: boolean): void {
  invalidateLane({ productType, organizationId }, refetchOf({ organizationId, paths: [path] }));
  if (hasCreates) emitRowsMissed({ productTypes: [productType] });
}

function requeue(entry: OwedRange, delayMs: number): void {
  const key = groupOf(entry);
  const existing = dirty.get(key);
  if (existing) mergeRange(existing, entry);
  else dirty.set(key, { ...entry, dueAt: Date.now() + delayMs });
  armTimer();
}

function mergeRange(into: OwedRange, from: Pick<OwedRange, 'tenantId' | 'paths' | 'afterSeq' | 'untilSeq' | 'hasCreates' | 'propagations'>): void {
  into.tenantId ??= from.tenantId;
  for (const path of from.paths) into.paths.add(path);
  into.afterSeq = Math.min(into.afterSeq, from.afterSeq);
  into.untilSeq = Math.max(into.untilSeq, from.untilSeq);
  into.hasCreates ||= from.hasCreates;
  into.propagations.push(...from.propagations);
}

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

  // Flush pending lanes when hiding (before potential offline) and promote visible lanes on return.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) void flushAllNow();
    else promoteOnScreen();
  });

  onlineManager.subscribe((online) => {
    if (online) armTimer();
  });

  // Promote lanes when a list mounts without a route navigation (e.g., drawers or panels).
  queryClient.getQueryCache().subscribe((event) => {
    if (event.type === 'observerAdded' && dirty.size > 0) promoteOnScreen();
  });

  getRouter().subscribe('onLoad', promoteOnScreen);
}
