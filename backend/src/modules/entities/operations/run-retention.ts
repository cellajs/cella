// review:unreviewed

import { sql } from 'drizzle-orm';
import { objectEntries } from 'shared/utils/object-keys';
import type { DbContext } from '#/core/context';
import { getMaintenanceDb } from '#/db/db';
import { retentionBatches } from '#/db/retention-batches';
import { appRetentionSteps } from '#/db/retention-steps.app';
import { removeExpiredChannels } from '#/modules/entities/operations/remove-expired-channels';
import { deleteQuietTenants } from '#/modules/tenants/operations/delete-quiet-tenants';
import { removeInactiveAccounts } from '#/modules/user/operations/remove-inactive-accounts';
import { log } from '#/utils/logger';

/**
 * What ends by a rule that takes more than one statement, in order: a removed channel ends memberships, and an account
 * left without one may then go the same night.
 */
const lifecycleSteps = {
  expiredChannels: removeExpiredChannels,
  inactiveAccounts: removeInactiveAccounts,
  quietTenants: deleteQuietTenants,
} satisfies Record<string, (ctx: DbContext) => Promise<void>>;

/**
 * Runs the app's retention steps, repeats each batch statement until it touches no row, then runs the lifecycle steps:
 * a failed run keeps what it committed. The maintenance connection reads and deletes past RLS.
 * @throws When `DATABASE_ADMIN_URL` is not set or a statement fails, and after every lifecycle step ran when one of
 * them failed: the jobs health shows a failed run.
 */
export async function runRetention(): Promise<void> {
  const db = getMaintenanceDb('retention');
  for (const step of appRetentionSteps) await db.execute(sql.raw(step.sql));
  for (const statement of retentionBatches) {
    let touched = 1;
    while (touched > 0) touched = (await db.execute<never>(sql.raw(statement))).rowCount ?? 0;
  }

  const failed: string[] = [];
  for (const [name, step] of objectEntries(lifecycleSteps)) {
    try {
      await step({ var: { db } });
    } catch (error) {
      failed.push(name);
      log.error('A retention step failed', { step: name, err: error });
    }
  }
  if (failed.length > 0) throw new Error(`Retention failed at: ${failed.join(', ')}`);
}
