// review:reviewed by:flipvanhaaren (2026-12-16, f20a93d9)

import type { ComponentType } from 'react';
import type { StateStorage } from 'zustand/middleware';
import { appMemoryBoot } from '~/lib/memory-boot.app';

/** A page load that keeps nothing on the device, described by the app's `appMemoryBoot`. */
export interface MemoryBoot {
  /** Start path of the in-memory router: the address bar and the Back button stay the page's. */
  path: string;
  /**
   * Answers API requests in the browser; absent, requests go to the API. It imports its answers on a request: the
   * start-up never waits for a chunk, which would wait for the start-up chunk in turn.
   */
  fetch?: typeof fetch;
  /** Shows over the layout, such as a demo's notice; like every import of `memory-boot.app.ts`, it reaches no module that reads `memoryBoot`. */
  Header?: ComponentType;
}

/** Read once, before any store loads: `memory-boot.app.ts` imports no module that reads `memoryBoot`. */
export const memoryBoot = appMemoryBoot();

/** Stores nothing: a persisted store over it lives in memory alone, and starts from `readFrom`, which is never written. */
export const memoryStorage = (readFrom?: Storage): StateStorage => ({
  getItem: (name) => readFrom?.getItem(name) ?? null,
  setItem: () => {},
  removeItem: () => {},
});
