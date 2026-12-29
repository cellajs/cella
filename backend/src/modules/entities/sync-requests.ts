// review:unreviewed

import { setTimeout as sleep } from 'node:timers/promises';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import type { DbOrTx } from '#/db/db';
import { type SyncCorrection, syncIncidentsTable, syncStateId, syncStateTable } from '#/modules/entities/sync-state-db';

/** CDC sync counter command: `verify` counters against tables or `rebuild` them from tables. */
export type SyncCounterRequest = NonNullable<typeof syncStateTable.$inferSelect.requested>;

/** CDC response to a sync counter command. */
export interface SyncCounterResult {
  /** False when CDC did not respond within the timeout. */
  responded: boolean;
  /** Counter discrepancies detected and rebuilt during `verify`; empty on clean verify or `rebuild`. */
  differences: SyncCorrection[];
  /** Sync counter generation after the response. */
  generation: number;
}

const responsePollMs = 500;

const keepsRebuildRequest = sql`${syncStateTable.requested} IS DISTINCT FROM 'rebuild'`;

/**
 * Requests CDC to verify or rebuild sync counters (`unlessRequested` preserves any pending request).
 * A verify never replaces a pending rebuild: that request may be a lost slot's, whose rebuild did not commit yet.
 * @returns Database timestamp before the write; a later `responded_at` marks completion.
 */
export const requestSyncCounters = async (db: DbOrTx, request: SyncCounterRequest, { unlessRequested = false } = {}): Promise<string> => {
  const [{ since }] = (await db.execute<{ since: string }>(sql`SELECT clock_timestamp()::timestamp::text AS since`)).rows;
  await db
    .insert(syncStateTable)
    .values({ id: syncStateId, requested: request })
    .onConflictDoUpdate({
      target: syncStateTable.id,
      set: { requested: request },
      setWhere: unlessRequested ? isNull(syncStateTable.requested) : request === 'verify' ? keepsRebuildRequest : undefined,
    });
  return since;
};

/** Returns the pending CDC sync counter request, or null if none is queued. */
export const findSyncCounterRequest = async (db: DbOrTx): Promise<SyncCounterRequest | null> => {
  const [state] = await db.select({ requested: syncStateTable.requested }).from(syncStateTable).where(eq(syncStateTable.id, syncStateId));
  return state?.requested ?? null;
};

/** Clears an abandoned request from `sync_state` without overwriting a newer request of the other kind. */
export const clearSyncCounterRequest = async (db: DbOrTx, request: SyncCounterRequest): Promise<void> => {
  await db
    .update(syncStateTable)
    .set({ requested: null })
    .where(and(eq(syncStateTable.id, syncStateId), eq(syncStateTable.requested, request)));
};

/**
 * Marks a CDC request complete by clearing `requested` and stamping `responded_at`.
 * The stamp is the wall clock, as `since` is: the transaction's start can lie before a request made during it.
 */
export const completeSyncCounterRequest = async (db: DbOrTx, request: SyncCounterRequest): Promise<void> => {
  await db
    .update(syncStateTable)
    .set({ requested: null, respondedAt: sql`clock_timestamp()` })
    .where(and(eq(syncStateTable.id, syncStateId), eq(syncStateTable.requested, request)));
};

/**
 * Polls `sync_state` until CDC responds after `since` or `waitSeconds` elapses.
 * A verify without a response is cleared; a rebuild request stays until CDC runs it, as a lost slot's does.
 */
export const awaitSyncCounterResult = async (
  db: DbOrTx,
  request: SyncCounterRequest,
  since: string,
  waitSeconds: number,
): Promise<SyncCounterResult> => {
  const deadline = Date.now() + waitSeconds * 1000;
  let generation = 1;

  while (true) {
    const [state] = await db
      .select({ generation: syncStateTable.generation, responded: sql<boolean>`coalesce(${gt(syncStateTable.respondedAt, since)}, false)` })
      .from(syncStateTable)
      .where(eq(syncStateTable.id, syncStateId));
    generation = state?.generation ?? generation;

    if (state?.responded) {
      if (request === 'rebuild') return { responded: true, differences: [], generation };
      const incidents = await db
        .select({ corrections: syncIncidentsTable.corrections })
        .from(syncIncidentsTable)
        .where(and(gt(syncIncidentsTable.createdAt, since), eq(syncIncidentsTable.reason, 'wrong_counters')))
        .orderBy(syncIncidentsTable.createdAt);
      return { responded: true, differences: incidents.flatMap((incident) => incident.corrections), generation };
    }

    if (Date.now() >= deadline) break;
    await sleep(responsePollMs);
  }

  if (request === 'verify') await clearSyncCounterRequest(db, request);
  return { responded: false, differences: [], generation };
};
