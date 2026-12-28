// review:unreviewed

import { frontierPrefix, lastMovePrefix, signalCounterPrefix } from '#/modules/entities/counter-keys';

/** Extracts durable signal counters, and frontiers and last moves by product type, from a `channel_counters.counts` object. */
export function parseCounterCounts(counts: Record<string, unknown>) {
  const frontiers: Record<string, number> = {};
  const lastMoves: Record<string, number> = {};
  const signals: Record<string, number> = {};

  for (const [key, value] of Object.entries(counts)) {
    if (typeof value !== 'number') continue;
    if (key.startsWith(signalCounterPrefix)) signals[key.slice(signalCounterPrefix.length)] = value;
    else if (key.startsWith(frontierPrefix)) frontiers[key.slice(frontierPrefix.length)] = value;
    else if (key.startsWith(lastMovePrefix)) lastMoves[key.slice(lastMovePrefix.length)] = value;
  }

  return { signals, frontiers, lastMoves };
}
