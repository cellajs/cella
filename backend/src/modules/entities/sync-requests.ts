import { setTimeout as sleep } from 'node:timers/promises';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import type { DbOrTx } from '#/db/db';
import { type SyncCorrection, syncIncidentsTable, syncStateId, syncStateTable } from '#/modules/entities/sync-state-db';

/** A request to the CDC worker: `verify` its books against the tables, or `rebuild` them from the tables. */
export type BooksRequest = NonNullable<typeof syncStateTable.$inferSelect.requested>;

/** The worker's answer to a request. */
export interface BooksAnswer {
  /** False when the worker stamped nothing within the wait: it is not running, or it reads no stream. */
  answered: boolean;
  /** Counters a verify found wrong, then rebuilt by the worker; empty for right books and for a rebuild. */
  differences: SyncCorrection[];
  /** The generation of the books after the answer. */
  generation: number;
}

const answerPollMs = 500;

/**
 * Asks the CDC worker to verify or rebuild its books; a rebuild request also reaches a worker at its next start.
 * @param db - A connection that may write `sync_state`.
 * @param options - `unlessRequested` leaves a request that already waits as it is.
 * @returns The database's clock right before the write: an `answered_at` after it answers this request.
 */
export const requestBooks = async (db: DbOrTx, request: BooksRequest, { unlessRequested = false } = {}): Promise<string> => {
  const [{ since }] = (await db.execute<{ since: string }>(sql`SELECT clock_timestamp()::timestamp::text AS since`)).rows;
  await db
    .insert(syncStateTable)
    .values({ id: syncStateId, requested: request })
    .onConflictDoUpdate({
      target: syncStateTable.id,
      set: { requested: request },
      setWhere: unlessRequested ? isNull(syncStateTable.requested) : undefined,
    });
  return since;
};

/** The request that waits for the worker, or null when nothing is asked for. */
export const findBooksRequest = async (db: DbOrTx): Promise<BooksRequest | null> => {
  const [state] = await db.select({ requested: syncStateTable.requested }).from(syncStateTable).where(eq(syncStateTable.id, syncStateId));
  return state?.requested ?? null;
};

/** Takes a given-up request out of `sync_state`; a request of the other kind, written since, stays. */
export const clearBooksRequest = async (db: DbOrTx, request: BooksRequest): Promise<void> => {
  await db
    .update(syncStateTable)
    .set({ requested: null })
    .where(and(eq(syncStateTable.id, syncStateId), eq(syncStateTable.requested, request)));
};

/** Clears a request the worker answered and stamps `answered_at`, which ends the asker's wait. */
export const answerBooksRequest = async (db: DbOrTx, request: BooksRequest): Promise<void> => {
  await db
    .update(syncStateTable)
    .set({ requested: null, answeredAt: sql`now()` })
    .where(and(eq(syncStateTable.id, syncStateId), eq(syncStateTable.requested, request)));
};

/**
 * Waits for the worker's answer; a request unanswered in time is taken back and does not run later.
 * @param db - The connection the request was written on.
 * @param since - What `requestBooks` returned.
 */
export const awaitBooksAnswer = async (db: DbOrTx, request: BooksRequest, since: string, waitSeconds: number): Promise<BooksAnswer> => {
  const deadline = Date.now() + waitSeconds * 1000;
  let generation = 1;

  while (true) {
    const [state] = await db
      .select({ generation: syncStateTable.generation, answered: sql<boolean>`coalesce(${gt(syncStateTable.answeredAt, since)}, false)` })
      .from(syncStateTable)
      .where(eq(syncStateTable.id, syncStateId));
    generation = state?.generation ?? generation;

    if (state?.answered) {
      if (request === 'rebuild') return { answered: true, differences: [], generation };
      const incidents = await db
        .select({ corrections: syncIncidentsTable.corrections })
        .from(syncIncidentsTable)
        .where(and(gt(syncIncidentsTable.createdAt, since), eq(syncIncidentsTable.reason, 'wrong_books')))
        .orderBy(syncIncidentsTable.createdAt);
      return { answered: true, differences: incidents.flatMap((incident) => incident.corrections), generation };
    }

    if (Date.now() >= deadline) break;
    await sleep(answerPollMs);
  }

  await clearBooksRequest(db, request);
  return { answered: false, differences: [], generation };
};
