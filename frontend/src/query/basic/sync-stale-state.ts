/** Infinity: `'static'` would also ignore the invalidations catchup reconciles with. */
const syncTrustedStaleTime = Number.POSITIVE_INFINITY;

const syncFallbackStaleTime = 5 * 60 * 1000;

/** Only a hard stream error sets this false: catchup reconciles every new connection. */
let syncStreamHealthy = true;

/** True while the server says CDC is not reading: the open stream delivers no changes until CDC reads again. */
let syncCdcAway = false;

export function setSyncStreamHealthy(healthy: boolean): void {
  syncStreamHealthy = healthy;
}

export function setSyncCdcAway(away: boolean): void {
  syncCdcAway = away;
}

export const syncStaleTime = (): number => (syncStreamHealthy && !syncCdcAway ? syncTrustedStaleTime : syncFallbackStaleTime);
