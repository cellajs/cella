// review:unreviewed

import process from 'node:process';
import { migrateWithReport } from '../scripts/db/migrate-with-report';

try {
  await migrateWithReport();
  process.exit(0);
} catch (error) {
  // Exported because one-shot container output is not collected: the SDK is built before the line is logged.
  const { otel } = await import('#/lib/tracing');
  const { baseLog } = await import('#/lib/pino');
  baseLog.fatal('Migrate companion failed', { err: error });
  await otel.forceFlush();
  process.exit(1);
}
