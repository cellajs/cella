// review:unreviewed

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import process from 'node:process';
import { sql } from 'drizzle-orm';
import { failedQueryReason } from 'shared/telemetry/failed-query';
import { getMaintenanceDb } from '#/db/db';
import { migrateSessionTimeouts } from '#/db/migrate-timeouts';
import { migrateWithReport } from './migrate-with-report';

/** Holds the process id of the file watcher this checkout last migrated under. */
const watcherFile = 'node_modules/.migrated-under';

/**
 * Migrates at the first start under a file watcher, so once per `pnpm dev`. A restart after a save leaves the database
 * as it is: code may name a table before `pnpm generate` writes its migration.
 * @throws When the database does not respond, with the usual cause on a developer's machine, or a step of the migration fails.
 */
export async function migrateOnDevStart(): Promise<void> {
  const watcher = String(process.ppid);
  if (existsSync(watcherFile) && readFileSync(watcherFile, 'utf8') === watcher) return;

  // Asked as the owner: a new database has no runtime login yet.
  await getMaintenanceDb('migrations', migrateSessionTimeouts)
    .execute(sql`SELECT 1`)
    .catch((error: Error) => {
      throw new Error(`PostgreSQL does not respond: ${failedQueryReason(error.cause)}. Is Docker running? Try: pnpm docker`);
    });
  await migrateWithReport();
  writeFileSync(watcherFile, watcher);
}
