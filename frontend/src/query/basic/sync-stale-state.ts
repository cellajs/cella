/** StaleTime while the sync engine owns freshness: Infinity, since `'static'` would also ignore the invalidations catchup reconciles with. */
const syncTrustedStaleTime = Number.POSITIVE_INFINITY;

const syncFallbackStaleTime = 5 * 60 * 1000;

/** What the leader tab's stream says of live delivery. */
export interface SyncHealth {
  /** False only after a hard stream error: catchup reconciles every connection. */
  streamHealthy: boolean;
  /** True while the server says no CDC worker reads: the stream is open and brings no change of others until the worker reads on. */
  workerAway: boolean;
}

/** Held below realtime to avoid a circular import. */
let syncHealth: SyncHealth = { streamHealthy: true, workerAway: false };

export function setSyncHealth(health: SyncHealth): void {
  syncHealth = health;
}

/**
 * StaleTime of the product queries the catchup pipeline covers, from the health the realtime stream sets: Infinity
 * while the stream is healthy and the server's worker reads, otherwise the 5 minute fallback.
 */
export const syncStaleTime = (): number => (syncHealth.streamHealthy && !syncHealth.workerAway ? syncTrustedStaleTime : syncFallbackStaleTime);
