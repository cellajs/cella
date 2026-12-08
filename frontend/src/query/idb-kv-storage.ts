import type { StateStorage } from 'zustand/middleware';
import { getLocalUserDb, type LocalUserDatabase } from '~/query/local-user-db';
import { onPageHide } from '~/utils/on-page-hide';

/** Batches a burst of writes into one transaction. */
const writeDebounceMs = 250;

const flushers = new Set<() => void>();

/**
 * A put during a reload's pagehide does not commit: a write that must survive a reload calls this when it is made.
 * A hide listener registered after this module's own calls this after its write.
 */
export const flushKvWrites = () => {
  for (const flush of flushers) flush();
};

onPageHide(flushKvWrites);

type PendingWrite = { value: string; db: LocalUserDatabase };

interface KvStorageOptions {
  /** A set value is stored once this wait settles, with no debounce. */
  writeAfter?: () => Promise<void>;
}

/** Per-user Zustand storage: every operation resolves the bound database again and does nothing while signed out. */
export function idbKvStorage(key: string, { writeAfter }: KvStorageOptions = {}): StateStorage {
  let pending: PendingWrite | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  /** The value whose wait is under way; a newer `pending` value starts its own wait after that wait settles. */
  let riding: PendingWrite | null = null;

  const put = ({ value, db }: PendingWrite) => {
    // Skip if signed out or rebound to another user since scheduling (cross-user isolation).
    if (getLocalUserDb() === db) void db.kv.put({ key, value });
  };

  const flush = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    if (!pending) return;
    put(pending);
    pending = null;
  };
  // An early put from `flushKvWrites` would reach disk ahead of what the store waits for.
  if (!writeAfter) flushers.add(flush);

  const putAfter = (wait: () => Promise<void>) => {
    const ride = pending;
    riding = ride;
    void wait().then(() => {
      if (!ride || riding !== ride) return;
      put(ride);
      if (pending === ride) {
        pending = null;
        riding = null;
      } else putAfter(wait);
    });
  };

  return {
    getItem: async () => {
      const db = getLocalUserDb();
      // A write still waiting is newer than the disk, for the database it was made in.
      if (pending?.db === db) return pending.value;
      const row = await db?.kv.get(key);
      // Unbound or rebound while the read ran: the row is not this binding's.
      return getLocalUserDb() === db ? (row?.value ?? null) : null;
    },
    setItem: (_name, value) => {
      const db = getLocalUserDb();
      if (!db) return;
      pending = { value, db };
      if (writeAfter) {
        if (!riding) putAfter(writeAfter);
        return;
      }
      if (timer) clearTimeout(timer);
      timer = setTimeout(flush, writeDebounceMs);
    },
    removeItem: async () => {
      if (timer) clearTimeout(timer);
      timer = null;
      pending = null;
      riding = null;
      await getLocalUserDb()?.kv.delete(key);
    },
  };
}
