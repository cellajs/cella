// review status:unreviewed

import type { ComponentType } from 'react';
import type { StateStorage } from 'zustand/middleware';
import { appMemoryBoot } from '~/lib/memory-boot.app';

/** A page load that keeps nothing on the device, described by the app's `appMemoryBoot`. */
export interface MemoryBoot {
  /** Start path of the in-memory router: the address bar and the Back button stay the page's. */
  path: string;
  /** Loads a `fetch` that answers API requests in the browser; absent, requests go to the API. */
  loadFetch?: () => Promise<typeof fetch>;
  /** Shows over the layout, such as a demo's notice; like every import of `memory-boot.app.ts`, it reaches no module that reads `memoryBoot`. */
  Header?: ComponentType;
}

/** Read once, before any store loads: `memory-boot.app.ts` imports no module that reads `memoryBoot`. */
export const memoryBoot = appMemoryBoot();

/** Keeps a persisted store in memory; reads fall back to `readFrom`, which is never written. */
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
