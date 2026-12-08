import type { StateStorage } from 'zustand/middleware';
import { getLocalUserDb, type LocalUserDatabase } from '~/query/local-user-db';
import { onPageHide } from '~/utils/on-page-hide';

/** Trailing-debounce window: batches a burst of writes into one transaction. */
const writeDebounceMs = 250;

/** Flush callbacks for every live store, invoked on tab hide for best-effort durability. */
const flushers = new Set<() => void>();

/**
 * Issue every store's pending write now. A put issued while the page unloads (a reload's pagehide) does not commit,
 * so a write that has to survive a reload calls this when it is made. A hide listener registered after this module's
 * own calls it after its write.
 */
export const flushKvWrites = () => {
  for (const flush of flushers) flush();
};

onPageHide(flushKvWrites);

type PendingWrite = { value: string; db: LocalUserDatabase };

/** The records of stores that describe cached rows, by key: the persister stores each in its next cache write. */
export const cacheWriteRecords = new Map<string, PendingWrite>();

let requestCacheWrite = () => {};

/** Sets what a record set into {@link cacheWriteRecords} calls: the persister arms its next write. */
export function onCacheWriteRecord(listener: () => void): void {
  requestCacheWrite = listener;
}

/** A store's value: a write still waiting is newer than the disk, for the database it was made in. */
async function readValue(key: string, pending: PendingWrite | null | undefined): Promise<string | null> {
  const db = getLocalUserDb();
  if (pending?.db === db) return pending.value;
  const row = await db?.kv.get(key);
  // Unbound or rebound while the read ran: the row is not this binding's.
  return getLocalUserDb() === db ? (row?.value ?? null) : null;
}

/**
 * Per-user Zustand storage over the live app database: writes are trailing-debounced per store, signed-out operations
 * no-op, and every operation re-resolves the bound database.
 */
export function idbKvStorage(key: string): StateStorage {
  let pending: PendingWrite | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const flush = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    if (!pending) return;
    // Skip if signed out or rebound to another user since scheduling (cross-user isolation).
    if (getLocalUserDb() === pending.db) void pending.db.kv.put({ key, value: pending.value });
    pending = null;
  };
  flushers.add(flush);

  return {
    getItem: () => readValue(key, pending),
    setItem: (_name, value) => {
      const db = getLocalUserDb();
      if (!db) return;
      pending = { value, db };
      if (timer) clearTimeout(timer);
      timer = setTimeout(flush, writeDebounceMs);
    },
    removeItem: async () => {
      if (timer) clearTimeout(timer);
      timer = null;
      pending = null;
      await getLocalUserDb()?.kv.delete(key);
    },
  };
}

/**
 * Per-user Zustand storage for a store whose record describes cached rows: the persister stores a value set in its next
 * cache write, beside the rows of the same moment.
 */
export function cacheWriteKvStorage(key: string): StateStorage {
  return {
    getItem: () => readValue(key, cacheWriteRecords.get(key)),
    setItem: (_name, value) => {
      const db = getLocalUserDb();
      if (!db) return;
      cacheWriteRecords.set(key, { value, db });
      requestCacheWrite();
    },
    removeItem: async () => {
      cacheWriteRecords.delete(key);
      await getLocalUserDb()?.kv.delete(key);
    },
  };
}
