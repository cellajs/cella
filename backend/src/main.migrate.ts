// review:unreviewed

import process from 'node:process';
import { sleep } from 'shared/utils/sleep';
import { migrateWithReport } from '../scripts/db/migrate-with-report';

try {
  await migrateWithReport();
  process.exit(0);
} catch (error) {
  // Log to OTel because one-shot container output is not collected, then wait through the batch interval.
  const { baseLog } = await import('#/lib/pino');
  baseLog.fatal('Migrate companion failed', { err: error });
  await sleep(6000);
  process.exit(1);
}
