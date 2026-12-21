// review:unreviewed

import { createJSONStorage, type StateStorage } from 'zustand/middleware';
import { isEmbedded } from '~/lib/embedded-context';
import { frameKvStorage } from '~/query/frame-storage';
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
function idbKvStorage(key: string): StateStorage {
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

/** A per-user store: rehydrated when a user binds, reset when the user signs out. */
export interface LocalUserStore {
  persist: { rehydrate: () => void | Promise<void> };
  getState: () => { reset: () => void };
}

interface LocalUserStoreEntry {
  store: () => LocalUserStore;
  keepInFrame: boolean;
}

/** Every store `localUserPersist` set up, in module load order; `local-user-storage` rehydrates and resets them. */
export const localUserStores: LocalUserStoreEntry[] = [];

/**
 * Persist options of a per-user store, kept as `base` in the bound user's `kv` table, and registers the store.
 * Its `<name>-module` file imports the store: registered before the first bind, it is rehydrated before the page renders.
 * Annotate the getter, `(): LocalUserStore => useXStore`: TypeScript cannot infer a store's type inside its own initializer.
 * `keepInFrame` marks unsent work, which an embedded frame keeps in its session storage; there every other store lives in memory.
 */
export function localUserPersist(base: string, store: () => LocalUserStore, { keepInFrame = false } = {}) {
  localUserStores.push({ store, keepInFrame });
  return {
    name: base,
    // A store created after the bind hydrates at once; frame storage reads nothing before its user binds.
    skipHydration: isEmbedded ? !keepInFrame : !getLocalUserDb(),
    storage: createJSONStorage(() => (isEmbedded && keepInFrame ? frameKvStorage(base) : idbKvStorage(base))),
  };
}
