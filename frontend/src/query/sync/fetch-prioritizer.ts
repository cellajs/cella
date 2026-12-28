// review:unreviewed

import { onlineManager } from '@tanstack/react-query';
import type { ProductEntityType } from 'shared';
import { jitterHash } from 'shared/sync/jitter-hash';
import { backgroundTierMs } from 'shared/sync/sync-pace';
import { uuidv7 } from 'uuidv7';
import { isPageVisible, onPageVisibilityChange } from '~/lib/page-visibility';
import { hasEntityQueryKeys } from '~/query/lists/entity-query-registry';
import type { RowBase } from '~/query/lists/types';
import { queryClient } from '~/query/query-client';
import { getSyncTier, isPathOnScreen, type SyncTier } from '~/query/sync/on-screen';
import * as cacheOps from '~/query/sync/sync-cache';
import { applyRange, invalidateLane, type LaneRange, rangeOf } from '~/query/sync/sync-cursor';
import { emitRowsMissed, emitSyncedRows } from '~/query/sync/sync-events';
import { cursorOf, type Lane, syncStore } from '~/query/sync/sync-store';
import { getRouter } from '~/routes/-router-instance';

// One id per page load: browser tabs of one user fetch at different moments of a jitter window.
const jitterKey = uuidv7();
// Default jitter window when the server omits one.
const defaultJitterWindowMs = 15_000;
// A lane's pace is this part of its frame's jitter window: 2 ms per open stream that got the frame.
const paceShare = 0.1;
// Max retries for transient fetch errors before falling back to invalidation.
const maxFlushAttempts = 3;
const retryBaseMs = 2_000;

interface OwedRange extends LaneRange {
  /** Product paths from merged frames (organization first); fetched live if any path is on screen. */
  paths: Set<string>;
  dueAt: number;
  /** The mean time the lane waits after this range's read before it reads again, in ms. */
  paceMs: number;
  hasCreates: boolean;
  attempts: number;
}

interface EnqueueInput extends Pick<OwedRange, 'productType' | 'organizationId' | 'afterSeq' | 'untilSeq' | 'hasCreates'> {
  /** Stream frame product path, organization id first. */
  path: string;
  jitterWindow?: number;
}

// Pending ranges keyed by `groupOf`.
const dirty = new Map<string, OwedRange>();
// Groups with a fetch in flight: changes arriving meanwhile join the group's next fetch.
const busyGroups = new Set<string>();
// The earliest next read per group, set as a read starts: a lane on screen reads a first change at once, later ones at its pace.
const nextReadAt = new Map<string, number>();
let timer: ReturnType<typeof setTimeout> | null = null;
let listenersInstalled = false;

// Includes generation so ranges from before a sync counter reset stay separate.
const groupOf = ({ productType, organizationId, generation }: LaneRange | (Lane & Pick<LaneRange, 'generation'>)) =>
  `${generation}:${productType}:${organizationId}`;

/** Deterministic offset within a server jitter window for one client and lane (0 when `windowMs <= 0`), never past the background tier. */
export function spreadMoment(spreadKey: string, windowMs: number): number {
  return windowMs > 0 ? jitterHash(`${jitterKey}:${spreadKey}`) % Math.min(windowMs, backgroundTierMs.max) : 0;
}

function negotiatedDelay(tier: SyncTier, key: string, windowMs: number): number {
  return Math.min(Math.max(tier.min, spreadMoment(key, windowMs)), tier.max);
}

function tierOf({ organizationId, paths }: Pick<OwedRange, 'organizationId' | 'paths'>): SyncTier {
  return [...paths].map((path) => getSyncTier(organizationId, path)).reduce((fastest, tier) => (tier.min < fastest.min ? tier : fastest));
}

/** Enqueues an announced seq range for prioritized fetching (live when on screen). */
export function enqueueRange(input: EnqueueInput): void {
  const { productType, organizationId, path, afterSeq, untilSeq, hasCreates } = input;
  if (!hasEntityQueryKeys(productType)) return;

  if (untilSeq <= (cursorOf(input) ?? 0)) return;

  const range = rangeOf(organizationId, productType, { afterSeq, untilSeq });
  const key = groupOf(range);
  const windowMs = input.jitterWindow ?? defaultJitterWindowMs;
  const dueAt = Math.max(Date.now() + negotiatedDelay(getSyncTier(organizationId, path), key, windowMs), nextReadAt.get(key) ?? 0);
  const entry: OwedRange = {
    ...range,
    paths: new Set([path]),
    dueAt,
    paceMs: Math.min(windowMs * paceShare, backgroundTierMs.max),
    hasCreates,
    attempts: 0,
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

/** Flushes all pending ranges immediately (tests). */
export function flushAllNow(): Promise<void> {
  for (const entry of dirty.values()) entry.dueAt = 0;
  return flushDue();
}

/** Clears all pending ranges and timers (tests). */
export function resetFetchPrioritizer(): void {
  dirty.clear();
  nextReadAt.clear();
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
  const due: [string, OwedRange][] = [];
  for (const [key, entry] of dirty) {
    if (readableAt(entry) > now) continue;
    // Remove before awaiting so changes arriving mid-flight accumulate in `dirty` for the next pass.
    dirty.delete(key);
    due.push([key, entry]);
  }
  await Promise.all(
    due.map(async ([key, entry]) => {
      busyGroups.add(key);
      try {
        await flushGroup(entry);
      } finally {
        busyGroups.delete(key);
        armTimer();
      }
    }),
  );
  armTimer();
}

async function flushGroup(pending: OwedRange): Promise<void> {
  const { productType, organizationId, untilSeq, generation } = pending;
  // Sync counters were reset while queued; `applyRange` would reject the response.
  if (generation !== null && generation !== syncStore.getState().generation) return;

  // Advance `afterSeq` to the latest cursor and skip if already covered.
  const range = { ...pending, afterSeq: cursorOf(pending) ?? pending.afterSeq };
  if (untilSeq <= range.afterSeq) return;

  let rows: RowBase[] | null = null;
  // Drawn per read: readers who got one frame together read the next ones at different moments.
  nextReadAt.set(groupOf(pending), Date.now() + pending.paceMs * (0.5 + Math.random()));
  try {
    rows = await cacheOps.fetchRange(range);
  } catch {
    if (pending.attempts + 1 < maxFlushAttempts) {
      requeue({ ...range, attempts: pending.attempts + 1 }, retryBaseMs * 2 ** pending.attempts);
      return;
    }
  }

  const written = applyRange(range, rows, refetchOf(range));
  if (!written) return;

  if (rows) emitSyncedRows({ productType, organizationId, rows: written });
  else if (range.hasCreates) emitRowsMissed({ productTypes: [productType] });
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

function mergeRange(into: OwedRange, from: Pick<OwedRange, 'paths' | 'afterSeq' | 'untilSeq' | 'hasCreates' | 'paceMs'>): void {
  for (const path of from.paths) into.paths.add(path);
  into.paceMs = from.paceMs;
  into.afterSeq = Math.min(into.afterSeq, from.afterSeq);
  into.untilSeq = Math.max(into.untilSeq, from.untilSeq);
  into.hasCreates ||= from.hasCreates;
}

function promoteOnScreen(): void {
  const now = Date.now();
  let changed = false;
  for (const entry of dirty.values()) {
    const promotedAt = Math.max(now, nextReadAt.get(groupOf(entry)) ?? 0);
    if (promotedAt < entry.dueAt && tierOf(entry).min === 0) {
      entry.dueAt = promotedAt;
      changed = true;
    }
  }
  if (changed) void flushDue();
}

function installListeners(): void {
  if (listenersInstalled || typeof document === 'undefined') return;
  listenersInstalled = true;

  onPageVisibilityChange(() => {
    if (isPageVisible()) promoteOnScreen();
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
