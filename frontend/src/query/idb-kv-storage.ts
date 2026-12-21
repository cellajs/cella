// review:unreviewed

import type { StateStorage } from 'zustand/middleware';
import { getLocalUserDb, type LocalUserDatabase } from '~/query/local-user-db';
import { onPageHide } from '~/utils/on-page-hide';

const writeDebounceMs = 250;

const flushers = new Set<() => void>();

/** Flushes debounced KV writes immediately; call directly for writes that must commit before a reload. */
export const flushKvWrites = () => {
  for (const flush of flushers) flush();
};

onPageHide(flushKvWrites);

interface PendingWrite {
  value: string;
  db: LocalUserDatabase;
}

/** Per-user Zustand IndexedDB storage; resolves the active database per call and no-ops while signed out. */
export function idbKvStorage(key: string): StateStorage {
  let pending: PendingWrite | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const flush = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    if (!pending) return;
    // Skip if signed out or rebound to another user after scheduling.
    if (getLocalUserDb() === pending.db) void pending.db.kv.put({ key, value: pending.value });
    pending = null;
  };
  flushers.add(flush);

  return {
    getItem: async () => {
      const db = getLocalUserDb();
      if (pending?.db === db) return pending.value;
      const row = await db?.kv.get(key);
      // Guard against user rebind while the async read was in flight.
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
