// review:unreviewed

import process from 'node:process';
import pc from 'picocolors';
import { getMaintenanceDb } from '#/db/db';
import { describeMigrateTimeout, describeOpenTransactions } from '#/db/migrate-timeouts';
import { timestamp } from '#/utils/console';
import { migrateDatabase } from '../scripts/db/migrate-database';

try {
  await migrateDatabase((step) => console.info(`${timestamp()} [migrate] ${step}`));
  console.info(pc.green(`${timestamp()} [migrate] ✓ Migrations complete`));

  // Provision the system administrator only for an empty user table; the lazy import loads the init seed after the migrations.
  console.info(`${timestamp()} [migrate] Provisioning system admin (idempotent)...`);
  const { initSeed } = await import('../scripts/seeds/00-init.seed');
  await initSeed();
  console.info(pc.green(`${timestamp()} [migrate] ✓ Admin provisioned`));

  process.exit(0);
} catch (error) {
  const msg = error instanceof Error ? error.message : String(error);
  console.error(pc.red(`${timestamp()} [migrate] ✗ Migrate companion failed: ${msg}`));
  // A production failure shows only on the serial console: print the driver's cause with its TLS or auth detail.
  const cause = error instanceof Error ? error.cause : undefined;
  if (cause) {
    const causeMsg = cause instanceof Error ? `${cause.message}${cause.stack ? `\n${cause.stack}` : ''}` : String(cause);
    console.error(pc.red(`${timestamp()} [migrate]   cause: ${causeMsg}`));
  }
  // A session timeout means another session held what this run needed: name the wait and the open transactions.
  const timeoutHint = describeMigrateTimeout(error);
  if (timeoutHint) {
    console.error(pc.red(`${timestamp()} [migrate]   ${timeoutHint}`));
    const sessions = await describeOpenTransactions(getMaintenanceDb('migrate diagnostics')).catch(() => []);
    for (const session of sessions) console.error(`${timestamp()} [migrate]   open transaction: ${session}`);
  }
  // Log to OTel because one-shot container output is not collected, then wait through the batch interval.
  const { baseLog } = await import('#/lib/pino');
  baseLog.fatal('Migrate companion failed', { err: error });
  await new Promise((resolve) => setTimeout(resolve, 6000));
  process.exit(1);
}
