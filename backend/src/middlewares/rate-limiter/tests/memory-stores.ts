// review status:unreviewed

import { RateLimiterMemory } from 'rate-limiter-flexible';

/** In-memory stand-ins for the database stores, memoized by key prefix like production. */
export const memoryStores = new Map<string, RateLimiterMemory>();

/** Replaces the database stores with `RateLimiterMemory` instances; mock `helpers` with it after unmocking `core`. */
export const memoryStoresMock = async (importOriginal: () => Promise<Record<string, unknown>>) => ({
  ...(await importOriginal()),
  getRateLimiterInstance: (options: { keyPrefix?: string; points: number; duration: number; blockDuration?: number }) => {
    const keyPrefix = options.keyPrefix ?? '';
    const existing = memoryStores.get(keyPrefix);
    if (existing) return existing;
    const store = new RateLimiterMemory(options);
    memoryStores.set(keyPrefix, store);
    return store;
  },
});
