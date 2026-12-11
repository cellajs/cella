// review status:unreviewed

import { frontierPrefix, signalVersionPrefix } from '#/modules/entities/counter-keys';

/** Reads signal versions by signal type and frontiers by entity type from the `counts` of a `channel_counters` row. */
export function parseCounterCounts(counts: Record<string, unknown>) {
  const frontiers: Record<string, number> = {};
  const signals: Record<string, number> = {};

  for (const [key, value] of Object.entries(counts)) {
    if (typeof value !== 'number') continue;
    if (key.startsWith(signalVersionPrefix)) signals[key.slice(signalVersionPrefix.length)] = value;
    else if (key.startsWith(frontierPrefix)) frontiers[key.slice(frontierPrefix.length)] = value;
  }

  return { signals, frontiers };
}
