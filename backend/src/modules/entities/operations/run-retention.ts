// review:unreviewed

import { sql } from 'drizzle-orm';
import { getMaintenanceDb } from '#/db/db';
import { retentionBatches } from '#/db/retention-batches';
import { appRetentionSteps } from '#/db/retention-steps.app';
import { writeTransaction } from '#/db/write-transaction';
import { removeExpiredChannels } from '#/modules/entities/operations/remove-expired-channels';
import { deleteQuietTenants } from '#/modules/tenants/operations/delete-quiet-tenants';
import { deleteInactiveAccounts } from '#/modules/user/operations/delete-inactive-accounts';
import { log } from '#/utils/logger';

/**
 * What ends by a rule that takes more than one statement, in order: a removed channel ends memberships, and an account
 * left without one may then go the same night.
 */
const lifecycleSteps = [removeExpiredChannels, deleteInactiveAccounts, deleteQuietTenants];

/**
 * Runs the app's retention steps, repeats each batch statement until it touches no row, then runs the lifecycle steps:
 * a failed run keeps what it committed. The maintenance connection reads and deletes past RLS.
 * @throws When `DATABASE_ADMIN_URL` is not set or a statement fails, and after every lifecycle step ran when one of
 * them failed: the jobs health shows a failed run.
 */
export async function runRetention(): Promise<void> {
  const db = getMaintenanceDb('retention');
  const ctx = { var: { db } };
  // Each statement runs as a write of the job: a captured row it soft-deletes or archives records the job as its source.
  const run = (statement: string) => writeTransaction(ctx, (txCtx) => txCtx.var.db.execute<never>(sql.raw(statement)));
  for (const step of appRetentionSteps) await run(step.sql);
  for (const statement of retentionBatches) {
    let touched = 1;
    while (touched > 0) touched = (await run(statement)).rowCount ?? 0;
  }

  const failed: string[] = [];
  for (const step of lifecycleSteps) {
    try {
      await step(ctx);
    } catch (error) {
      failed.push(step.name);
      log.error('A lifecycle step of retention failed', { step: step.name, err: error });
    }
  }
  if (failed.length > 0) throw new Error(`Retention failed at: ${failed.join(', ')}`);
}
