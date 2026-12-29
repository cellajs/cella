// review:unreviewed

import { setTimeout as wait } from 'node:timers/promises';
import { and, asc, desc, eq, gt, isNotNull } from 'drizzle-orm';
import type { AnyPgColumn, PgTable } from 'drizzle-orm/pg-core';
import { getMaintenanceDb, type Tx } from '#/db/db';
import { syncBulkWritesTable } from '#/modules/entities/sync-state-db';
import { log } from '#/utils/logger';

/** Rows of one batch: its transaction holds their locks for about a second. */
const rowsPerBatch = 10_000;

/** Sorts below every row id: the first batch starts after it. */
const nilUuid = '00000000-0000-0000-0000-000000000000';

/** A change of stored shape that runs after a release, in batches, while the release's code reads both shapes. */
export interface Backfill {
  /** Label of its bulk write rows, which hold how far it got: a renamed backfill starts at the first row again. */
  name: string;
  /** The table it walks in id order, by a uuid `id`. */
  table: PgTable & { id: AnyPgColumn<{ data: string; notNull: true }> };
  /**
   * Converts the rows with `afterId < id <= lastId`, in the batch's transaction. It only updates rows, leaves `updatedAt`
   * alone and changes nothing the API serves; a row already in the new shape stays as it is.
   */
  convert: (tx: Tx, range: { afterId: string; lastId: string }) => Promise<unknown>;
}

/**
 * Runs a backfill from where its last batch ended to the last row, one transaction per batch. Each opens with a bulk
 * write row that holds the batch's last id: CDC discards the batch and rebuilds nothing, and clients keep what they hold.
 * After a batch it waits as long as the batch took, which leaves half of the time to CDC and to other writers.
 *
 * Call it from a job whose `expireInSeconds` covers the table. A run that stops is continued by the next one, and a
 * finished backfill costs two reads a run. Delete the job together with the code that reads the old shape.
 * @throws When `DATABASE_ADMIN_URL` is not set or a batch fails: the batches before it stay committed.
 */
export async function runBackfill({ name, table, convert }: Backfill): Promise<void> {
  const db = getMaintenanceDb('backfill');
  const [position] = await db
    .select({ lastId: syncBulkWritesTable.lastId })
    .from(syncBulkWritesTable)
    .where(and(eq(syncBulkWritesTable.label, name), isNotNull(syncBulkWritesTable.lastId)))
    .orderBy(desc(syncBulkWritesTable.lastId))
    .limit(1);
  let afterId = position?.lastId ?? nilUuid;
  let batches = 0;

  for (;;) {
    const startedAt = Date.now();
    const lastId = await db.transaction(async (tx) => {
      const batch = tx.select({ id: table.id }).from(table).where(gt(table.id, afterId)).orderBy(asc(table.id)).limit(rowsPerBatch).as('batch');
      const last = (await tx.select({ id: batch.id }).from(batch).orderBy(desc(batch.id)).limit(1)).at(0);
      if (!last) return null;
      // CDC reads what a transaction is from its first change: the bulk write row goes before any row of the batch.
      await tx.insert(syncBulkWritesTable).values({ label: name, lastId: last.id });
      await convert(tx, { afterId, lastId: last.id });
      return last.id;
    });
    if (!lastId) break;
    afterId = lastId;
    batches += 1;
    await wait(Date.now() - startedAt);
  }
  if (batches > 0) log.info('Backfill ran to the last row', { name, batches });
}
