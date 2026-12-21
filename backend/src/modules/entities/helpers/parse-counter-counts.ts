// review:unreviewed

import { frontierPrefix, signalCounterPrefix } from '#/modules/entities/counter-keys';

/** Extracts durable signal counters and entity frontiers from a `channel_counters.counts` object. */
export function parseCounterCounts(counts: Record<string, unknown>) {
  const frontiers: Record<string, number> = {};
  const signals: Record<string, number> = {};

  for (const [key, value] of Object.entries(counts)) {
    if (typeof value !== 'number') continue;
    if (key.startsWith(signalCounterPrefix)) signals[key.slice(signalCounterPrefix.length)] = value;
    else if (key.startsWith(frontierPrefix)) frontiers[key.slice(frontierPrefix.length)] = value;
  }

  return { signals, frontiers };
}
