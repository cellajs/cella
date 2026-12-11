// review status:unreviewed

import { isPlainCountKey } from '#/modules/entities/counter-keys';
import type { CounterDeltas } from '../types';

/** A `pg_current_snapshot()`: transactions below `xmin` ended, from `xmax` on not started, in `xip` still running. */
export interface Snapshot {
  xmin: bigint;
  xmax: bigint;
  xip: Set<bigint>;
}

const xidRange = 1n << 32n;

/** Parses the text form of `pg_current_snapshot()`: `xmin:xmax:xip,xip,...`. */
export function parseSnapshot(text: string): Snapshot {
  const [xmin, xmax, xip = ''] = text.split(':');
  if (!xmin || !xmax) throw new Error(`Not a snapshot: '${text}'`);
  return { xmin: BigInt(xmin), xmax: BigInt(xmax), xip: new Set(xip ? xip.split(',').map((id) => BigInt(id)) : []) };
}

/**
 * Whether a committed transaction was visible in a 64-bit snapshot: its 32-bit `xid` takes the epoch nearest to `xmax`.
 * @param xid - The transaction id from its BEGIN message.
 */
export function isVisibleIn(xid: number, snapshot: Snapshot): boolean {
  let full = (snapshot.xmax & ~(xidRange - 1n)) | BigInt(xid >>> 0);
  if (full - snapshot.xmax > xidRange / 2n) full -= xidRange;
  else if (snapshot.xmax - full > xidRange / 2n) full += xidRange;

  if (full < snapshot.xmin) return true;
  if (full >= snapshot.xmax) return false;
  return !snapshot.xip.has(full);
}

/** The plain counts of a set of deltas. */
export function plainCounts(deltas: CounterDeltas): CounterDeltas {
  const counts: CounterDeltas = new Map();
  for (const [channelKey, values] of deltas) {
    const plain = Object.fromEntries(Object.entries(values).filter(([key, value]) => isPlainCountKey(key) && value !== 0));
    if (Object.keys(plain).length) counts.set(channelKey, plain);
  }
  return counts;
}

/** Adds `source` into `target`, key by key. */
export function addCounts(target: CounterDeltas, source: CounterDeltas, sign: 1 | -1 = 1): void {
  for (const [channelKey, values] of source) {
    const into = target.get(channelKey) ?? {};
    for (const [key, value] of Object.entries(values)) into[key] = (into[key] ?? 0) + sign * value;
    target.set(channelKey, into);
  }
}

/** Prefix of the logical message a recount writes right after its snapshot: the marker. */
export const fenceMarkerPrefix = 'sync-fence';

interface OpenFence {
  mode: 'verify' | 'rebuild';
  snapshot: Snapshot;
  /** Content of the logical message written right after the snapshot. */
  marker: string;
  /** Plain counts of the transactions the count already saw, recorded since the snapshot. */
  counted: CounterDeltas;
  /** True once the stream has passed the snapshot; false when the fence ended before that. */
  passed: Promise<boolean>;
  settle: (passed: boolean) => void;
}

let current: OpenFence | null = null;

/** Fence around a table count: until its marker arrives, the stream may deliver transactions the count already saw. */
export const fence = {
  /** Opens a fence at a snapshot; a fence still open settles as not passed. */
  open(mode: OpenFence['mode'], snapshotText: string, marker: string): void {
    current?.settle(false);
    let settle: OpenFence['settle'] = () => {};
    const passed = new Promise<boolean>((resolve) => {
      settle = resolve;
    });
    current = { mode, snapshot: parseSnapshot(snapshotText), marker, counted: new Map(), passed, settle };
  },

  get mode(): OpenFence['mode'] | null {
    return current?.mode ?? null;
  },

  /** The open fence's marker, which tells it from a later fence; null when none is open. */
  get marker(): string | null {
    return current?.marker ?? null;
  },

  /** Whether the open fence's count already saw this transaction. */
  sawTransaction(xid: number): boolean {
    return current !== null && isVisibleIn(xid, current.snapshot);
  },

  /** Records plain counts of already counted transactions that a flush has just committed. */
  addCounted(deltas: CounterDeltas): void {
    if (current) addCounts(current.counted, deltas);
  },

  /** Called when a marker message arrives and everything before it is recorded. */
  markerArrived(marker: string): void {
    if (current?.marker === marker) current.settle(true);
  },

  /** Resolves when the open fence ends: true if the stream passed its snapshot, false if it closed or was replaced. */
  whenPassed(): Promise<boolean> {
    return current?.passed ?? Promise.resolve(false);
  },

  /** Closes the fence. @returns The plain counts of the already counted transactions recorded while it was open. */
  close(): CounterDeltas {
    const counted = current?.counted ?? new Map();
    current?.settle(false);
    current = null;
    return counted;
  },
};
