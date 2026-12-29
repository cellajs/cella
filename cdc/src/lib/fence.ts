// review:unreviewed

import { isPlainCountKey } from '#/modules/entities/counter-keys';
import type { CounterDeltas } from '../types';

/** Parsed `pg_current_snapshot()`: xids below `xmin` committed, >= `xmax` not started, `xip` in progress. */
export interface Snapshot {
  xmin: bigint;
  xmax: bigint;
  xip: Set<bigint>;
}

const xidRange = 1n << 32n;

/** Parses `pg_current_snapshot()` text (`xmin:xmax:xip,xip,...`). */
export function parseSnapshot(text: string): Snapshot {
  const [xmin, xmax, xip = ''] = text.split(':');
  if (!xmin || !xmax) throw new Error(`Not a snapshot: '${text}'`);
  return { xmin: BigInt(xmin), xmax: BigInt(xmax), xip: new Set(xip ? xip.split(',').map((id) => BigInt(id)) : []) };
}

/**
 * Returns whether a committed transaction was visible in a 64-bit snapshot (resolving 32-bit `xid` wraparound).
 * @param xid - Transaction id from the BEGIN message.
 */
export function isVisibleIn(xid: number, snapshot: Snapshot): boolean {
  let full = (snapshot.xmax & ~(xidRange - 1n)) | BigInt(xid >>> 0);
  if (full - snapshot.xmax > xidRange / 2n) full -= xidRange;
  else if (snapshot.xmax - full > xidRange / 2n) full += xidRange;

  if (full < snapshot.xmin) return true;
  if (full >= snapshot.xmax) return false;
  return !snapshot.xip.has(full);
}

/** Filters deltas to non-zero plain entity count keys. */
export function plainCounts(deltas: CounterDeltas): CounterDeltas {
  const counts: CounterDeltas = new Map();
  for (const [channelId, values] of deltas) {
    const plain = Object.fromEntries(Object.entries(values).filter(([key, value]) => isPlainCountKey(key) && value !== 0));
    if (Object.keys(plain).length) counts.set(channelId, plain);
  }
  return counts;
}

/** Adds `source` deltas into `target` in place, scaled by `sign`. */
export function addCounts(target: CounterDeltas, source: CounterDeltas, sign: 1 | -1 = 1): void {
  for (const [channelId, values] of source) {
    const into = target.getOrInsertComputed(channelId, () => ({}));
    for (const [key, value] of Object.entries(values)) into[key] = (into[key] ?? 0) + sign * value;
  }
}

/** Logical message prefix emitted right after a recount snapshot; payload is the fence id. */
export const fenceMessagePrefix = 'sync-fence';

interface OpenFence {
  mode: 'verify' | 'rebuild';
  snapshot: Snapshot;
  /** Payload of the logical message written right after the snapshot. */
  id: string;
  /** The organizations the recount covers; null covers every organization. */
  organizationIds: string[] | null;
  /** Plain counts of already-counted transactions committed since the snapshot. */
  counted: CounterDeltas;
  /** Resolves true once the stream passes the snapshot, or false if closed early. */
  passed: Promise<boolean>;
  settle: (passed: boolean) => void;
}

let current: OpenFence | null = null;

/** Tracks an in-flight table recount to prevent double-counting transactions already seen by its snapshot. */
export const fence = {
  /**
   * Opens a fence at `snapshotText`; settles any active fence as false.
   * @param organizationIds - The organizations the recount covers; null covers every organization.
   */
  open(mode: OpenFence['mode'], snapshotText: string, id: string, organizationIds: string[] | null): void {
    current?.settle(false);
    let settle: OpenFence['settle'] = () => {};
    const passed = new Promise<boolean>((resolve) => {
      settle = resolve;
    });
    current = { mode, snapshot: parseSnapshot(snapshotText), id, organizationIds, counted: new Map(), passed, settle };
  },

  get mode(): OpenFence['mode'] | null {
    return current?.mode ?? null;
  },

  /** Active fence id, or null when closed. */
  get id(): string | null {
    return current?.id ?? null;
  },

  /** The organizations of an open rebuild, whose recount the stream has not passed: none without one, null for every organization. */
  get rebuiltOrganizationIds(): string[] | null {
    return current?.mode === 'rebuild' ? current.organizationIds : [];
  },

  /**
   * Returns true if the active fence's recount already counted a change of transaction `xid`.
   * @param organizationId - The change's organization: a recount of listed organizations saw no other one's changes.
   */
  sawChange(xid: number, organizationId: string | null): boolean {
    if (!current) return false;
    const covered = current.organizationIds === null || (organizationId !== null && current.organizationIds.includes(organizationId));
    return covered && isVisibleIn(xid, current.snapshot);
  },

  /** Accumulates plain counts for already-counted transactions just committed by a flush. */
  addCounted(deltas: CounterDeltas): void {
    if (current) addCounts(current.counted, deltas);
  },

  /** Signals that a fence logical message arrived and all prior changes are recorded. */
  messageArrived(id: string): void {
    if (current?.id === id) current.settle(true);
  },

  /** Resolves true when the stream passes the snapshot, or false if closed or replaced. */
  whenPassed(): Promise<boolean> {
    return current?.passed ?? Promise.resolve(false);
  },

  /** Closes the active fence and returns plain counts accumulated while open. */
  close(): CounterDeltas {
    const counted = current?.counted ?? new Map();
    current?.settle(false);
    current = null;
    return counted;
  },
};
