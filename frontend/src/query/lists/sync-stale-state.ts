// review:unreviewed

import { z } from 'zod';

/** Infinity: `'static'` would also ignore the invalidations catchup reconciles with. */
const syncTrustedStaleTime = Number.POSITIVE_INFINITY;

const syncFallbackStaleTime = 5 * 60 * 1000;

/** What the leader tab's stream says of live delivery. */
export const syncHealthSchema = z.object({
  /** False only after a hard stream error: catchup reconciles every connection. */
  streamHealthy: z.boolean(),
  /** True while the server says CDC reads nothing: the open stream brings no change of others. */
  cdcAway: z.boolean(),
});

export type SyncHealth = z.infer<typeof syncHealthSchema>;

/** Held here, outside `sync/`, to avoid a circular import. */
let syncHealth: SyncHealth = { streamHealthy: true, cdcAway: false };

export function setSyncHealth(health: SyncHealth): void {
  syncHealth = health;
}

/** StaleTime of the product queries the catchup pipeline covers. */
export const syncStaleTime = (): number => (syncHealth.streamHealthy && !syncHealth.cdcAway ? syncTrustedStaleTime : syncFallbackStaleTime);
