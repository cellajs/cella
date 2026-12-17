// review:unreviewed

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import process from 'node:process';
import { getMaintenanceDb, pingDatabase } from '#/db/db';
import { migrateSessionTimeouts } from '#/db/migrate-timeouts';
import { migrateWithReport } from './migrate-with-report';

/** Holds the process id of the file watcher this checkout last migrated under. */
const watcherFile = 'node_modules/.migrated-under';

/**
 * Migrates at the first start under a file watcher, so once per `pnpm dev`. A restart after a save leaves the database
 * as it is: code may name a table before `pnpm generate` writes its migration.
 * @throws When the database does not answer, or a step of the migration fails.
 */
export async function migrateOnDevStart(): Promise<void> {
  const watcher = String(process.ppid);
  if (existsSync(watcherFile) && readFileSync(watcherFile, 'utf8') === watcher) return;

  // Pinged as the owner: a new database has no runtime login yet.
  await pingDatabase(getMaintenanceDb('migrations', migrateSessionTimeouts));
  await migrateWithReport();
  writeFileSync(watcherFile, watcher);
}
