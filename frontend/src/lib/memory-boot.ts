import type { StateStorage } from 'zustand/middleware';
import { appMemoryBoot } from '~/lib/memory-boot.app';

/** A page load that keeps nothing on the device, as the app's `appMemoryBoot` describes it. */
export interface MemoryBoot {
  /** The path its router opens on, in memory: the address stays as the page loaded, and Back stays the page's. */
  path: string;
  /** Loads what answers its API requests in the browser, before the first; without it they go to the API. */
  loadFetch?: () => Promise<typeof fetch>;
}

/** This page load when it keeps nothing on the device, else null. Read once, before any store loads: the app file imports no module that reads it. */
export const memoryBoot = appMemoryBoot();

/** Storage of a persisted store in a memory boot: memory, for the page's life. `readFrom` lends the values it starts from, without a write there. */
export function memoryStorage(readFrom?: Storage): StateStorage {
  const written = new Map<string, string>();
  return {
    getItem: (name) => written.get(name) ?? readFrom?.getItem(name) ?? null,
    setItem: (name, value) => {
      written.set(name, value);
    },
    removeItem: (name) => {
      written.delete(name);
    },
  };
}
