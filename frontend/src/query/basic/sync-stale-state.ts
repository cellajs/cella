/** Infinity: `'static'` would also ignore the invalidations catchup reconciles with. */
const syncTrustedStaleTime = Number.POSITIVE_INFINITY;

const syncFallbackStaleTime = 5 * 60 * 1000;

/** Only a hard stream error sets this false: catchup reconciles every new connection. */
let syncStreamHealthy = true;

/** True while the server says CDC is not reading: the open stream delivers no changes until CDC reads again. */
let syncWorkerAway = false;

export function setSyncStreamHealthy(healthy: boolean): void {
  syncStreamHealthy = healthy;
}

export function setSyncWorkerAway(away: boolean): void {
  syncWorkerAway = away;
}

export const syncStaleTime = (): number => (syncStreamHealthy && !syncWorkerAway ? syncTrustedStaleTime : syncFallbackStaleTime);
