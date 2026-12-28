// review:unreviewed

import { eq } from 'drizzle-orm';
import { baseDb } from '#/db/db';
import { TTLCache } from '#/lib/ttl-cache';
import { actorsTable } from '#/modules/actors/actors-db';
import { getIsoDate } from '#/utils/iso-date';
import { log } from '#/utils/logger';

const throttleMs = 5 * 60 * 1000;

/** When each actor was last stamped; past `maxEntries` the oldest entry goes, and that actor is stamped again early. */
const lastStamped = new TTLCache<number>({ maxEntries: 50_000, defaultTtlMs: throttleMs });

/** Writes `lastSeenAt` at most once per `throttleMs`; a failed write is not retried within the window. */
export const updateLastSeenAt = (actorId: string): void => {
  const now = Date.now();
  const last = lastStamped.get(actorId);
  if (last !== undefined && now - last < throttleMs) return;

  lastStamped.set(actorId, now);

  baseDb
    .update(actorsTable)
    .set({ lastSeenAt: getIsoDate() })
    .where(eq(actorsTable.id, actorId))
    .catch((err) => log.warn('Last seen stamp failed', { actorId, err }));
};
