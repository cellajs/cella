// review status:unreviewed

import { TTLCache } from '#/lib/ttl-cache';

interface PointsEntry {
  /** Last known DB count plus every fast-path consume since. */
  consumed: number;
  /** Portion of `consumed` that has been written to the DB. */
  flushed: number;
  /** When the counting window ends; the key's database row ends with it. */
  windowEnd: number;
}

/** Fraction of budget below which requests skip the DB entirely. */
const fastPathThreshold = 0.8;

/** One entry per limiter and key; eviction drops the least recently written: every write renews the TTL. */
const maxEntries = 50_000;

/** The longest window a limiter may count in process: an entry is kept this long after its last write. */
export const maxWindowMs = 60 * 60 * 1000;

const pointsCache = new TTLCache<PointsEntry>({ maxSize: maxEntries, defaultTtl: maxWindowMs });

/** The cache keeps an entry past its window, up to an hour after its last write. */
const liveEntry = (key: string): PointsEntry | undefined => {
  const entry = pointsCache.get(key);
  return entry && Date.now() < entry.windowEnd ? entry : undefined;
};

/**
 * Counts a consume in process as debt for `takeDebt`: a process reaches the threshold before its first flush.
 * @param windowMs - The limiter's counting window, which a key's first consume starts.
 */
export function tryFastConsume(key: string, cost: number, budget: number, windowMs: number): 'allow' | 'check-db' {
  const entry = liveEntry(key);
  const priorConsumed = entry?.consumed ?? 0;

  if (priorConsumed + cost >= budget * fastPathThreshold) return 'check-db';

  if (entry) {
    entry.consumed = priorConsumed + cost;
    pointsCache.set(key, entry);
  } else {
    pointsCache.set(key, { consumed: cost, flushed: 0, windowEnd: Date.now() + windowMs });
  }
  return 'allow';
}

/**
 * Claims the unflushed consumes; the calling code counts them in the database with its own request.
 * @returns The unflushed points, 0 once the key's window ended: points of an ended window never reach the next row.
 */
export function takeDebt(key: string): number {
  const entry = liveEntry(key);
  if (!entry) return 0;
  const debt = Math.max(0, entry.consumed - entry.flushed);
  entry.flushed = entry.consumed;
  pointsCache.set(key, entry);
  return debt;
}

/**
 * The key's database row opens with this time: the row and the in-process count restart together.
 * @returns Seconds left in the key's in-process window, the whole window for a key with no live count.
 */
export function windowSecondsLeft(key: string, windowMs: number): number {
  const entry = liveEntry(key);
  return Math.ceil((entry ? entry.windowEnd - Date.now() : windowMs) / 1000);
}

/** Adopts the row's count and `msBeforeNext` after a database request, accepted or refused. */
export function adoptDbCount(key: string, consumedPoints: number, msBeforeNext: number, windowMs: number): void {
  const now = Date.now();
  // A store that reports no time left leaves the entry its own window
  const ownEnd = liveEntry(key)?.windowEnd ?? now + windowMs;
  const windowEnd = msBeforeNext > 0 ? now + msBeforeNext : ownEnd;
  pointsCache.set(key, { consumed: consumedPoints, flushed: consumedPoints, windowEnd });
}

/** The key's count in process and the milliseconds left in its window; none for a key with no live count. */
export function localCount(key: string): { consumed: number; msLeft: number } | null {
  const entry = liveEntry(key);
  return entry ? { consumed: entry.consumed, msLeft: entry.windowEnd - Date.now() } : null;
}

/** Drops every in-process count. */
export function clearPointsCache(): void {
  pointsCache.clear();
}
