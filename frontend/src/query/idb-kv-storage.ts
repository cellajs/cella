// review:unreviewed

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

interface PendingWrite {
  value: string;
  db: LocalUserDatabase;
}

/** Per-user Zustand storage: every call resolves the bound database anew and does nothing while signed out. */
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
