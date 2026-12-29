// review:unreviewed

import { frontierPrefix, generationKey, lastMovePrefix, signalCounterPrefix } from '#/modules/entities/counter-keys';

/**
 * Extracts durable signal counters, frontiers and last moves by product type, and the sync counter generation, from a
 * `channel_counters.counts` object. The generation is 0 for an organization CDC never rebuilt.
 */
export function parseCounterCounts(counts: Record<string, unknown>) {
  const frontiers: Record<string, number> = {};
  const lastMoves: Record<string, number> = {};
  const signals: Record<string, number> = {};
  let generation = 0;

  for (const [key, value] of Object.entries(counts)) {
    if (typeof value !== 'number') continue;
    if (key === generationKey) generation = value;
    if (key.startsWith(signalCounterPrefix)) signals[key.slice(signalCounterPrefix.length)] = value;
    else if (key.startsWith(frontierPrefix)) frontiers[key.slice(frontierPrefix.length)] = value;
    else if (key.startsWith(lastMovePrefix)) lastMoves[key.slice(lastMovePrefix.length)] = value;
  }

  return { signals, frontiers, lastMoves, generation };
}
