// review:unreviewed

import pc from 'picocolors';
import { getMaintenanceDb } from '#/db/db';
import { describeMigrateTimeout, describeOpenTransactions } from '#/db/migrate-timeouts';
import { timestamp } from '#/utils/console';
import { migrateDatabase } from './migrate-database';

const report = (line: string) => console.info(`${timestamp()} [migrate] ${line}`);
const reportDone = (line: string) => console.info(pc.green(`${timestamp()} [migrate] ✓ ${line}`));
const reportFailure = (line: string) => console.error(pc.red(`${timestamp()} [migrate] ${line}`));

/**
 * Brings the database to this release and gives an empty one its system admin, with each step on the console.
 * @throws The failed step's error, after its cause and the sessions behind a timeout are printed.
 */
export async function migrateWithReport(): Promise<void> {
  try {
    await migrateDatabase(report);
    reportDone('Migrations complete');

    // Provision the system administrator only for an empty user table; the lazy import loads the init seed after the migrations.
    report('Provisioning system admin (idempotent)...');
    const { initSeed } = await import('../seeds/00-init.seed');
    await initSeed();
    reportDone('Admin provisioned');
  } catch (error) {
    reportFailure(`✗ Migration failed: ${error instanceof Error ? error.message : String(error)}`);
    // A production failure shows only on the serial console: print the driver's cause with its TLS or auth detail.
    const cause = error instanceof Error ? error.cause : undefined;
    if (cause) {
      const causeMsg = cause instanceof Error ? `${cause.message}${cause.stack ? `\n${cause.stack}` : ''}` : String(cause);
      reportFailure(`  cause: ${causeMsg}`);
    }
    // A session timeout means another session held what this run needed: name the wait and the open transactions.
    const timeoutHint = describeMigrateTimeout(error);
    if (timeoutHint) {
      reportFailure(`  ${timeoutHint}`);
      const sessions = await describeOpenTransactions(getMaintenanceDb('migrate diagnostics')).catch(() => []);
      for (const session of sessions) console.error(`${timestamp()} [migrate]   open transaction: ${session}`);
    }
    throw error;
  }
}
