// review:unreviewed

import { sql } from 'drizzle-orm';
import { getMaintenanceDb } from '#/db/db';
import { retentionBatches } from '#/db/retention-batches';
import { appRetentionSteps } from '#/db/retention-steps.app';

/**
 * Runs the app's retention steps, then repeats each batch statement until it touches no row: a failed run keeps the
 * batches it committed. The maintenance connection reads and deletes past RLS.
 * @throws When `DATABASE_ADMIN_URL` is not set or a statement fails: the jobs health shows a failed run.
 */
export async function runRetention(): Promise<void> {
  const db = getMaintenanceDb('retention');
  for (const step of appRetentionSteps) await db.execute(sql.raw(step.sql));
  for (const statement of retentionBatches) {
    let touched = 1;
    while (touched > 0) touched = (await db.execute<never>(sql.raw(statement))).rowCount ?? 0;
  }
}
