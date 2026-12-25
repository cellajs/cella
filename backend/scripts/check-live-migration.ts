// review:unreviewed

import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { localDatabaseUrl } from 'shared/local-database';
import { findLiveRelease, git } from './db/live-release';

const database = 'live_migration_check';

const live = await findLiveRelease();
if (!live) {
  console.info('No production environment: no database to migrate from an earlier release');
  process.exit(0);
}

/** Drops the scratch database; recreates it when `fresh`. */
const resetDatabase = async (fresh: boolean) => {
  const client = new pg.Client({ connectionString: localDatabaseUrl('test', 'postgres') });
  await client.connect();
  try {
    await client.query(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
    if (fresh) await client.query(`CREATE DATABASE ${database}`);
  } finally {
    await client.end();
  }
};

const folder = mkdtempSync(join(tmpdir(), 'live-migration-'));
try {
  const archive = join(folder, 'drizzle.tar');
  git('archive', '--output', archive, live, 'backend/drizzle');
  execFileSync('tar', ['-xf', archive, '-C', folder]);
  await resetDatabase(true);

  // Set before the imports below: the env module reads them as it loads.
  Object.assign(process.env, {
    SERVICE: 'migrate',
    DATABASE_URL: localDatabaseUrl('test', 'runtime_role', database),
    DATABASE_ADMIN_URL: localDatabaseUrl('test', 'postgres', database),
  });
  const { getMaintenanceDb } = await import('#/db/db');
  const { createDbRoles } = await import('./db/create-db-roles');
  const { runMigrations } = await import('./db/migrate-database');
  const { migrateWithReport } = await import('./db/migrate-with-report');

  const db = getMaintenanceDb('live migration check');
  try {
    await createDbRoles();
    await runMigrations(db, join(folder, 'backend/drizzle'));
    console.info(`✓ An empty database holds the migrations of ${live}, the live release`);
    await migrateWithReport();
    console.info('✓ It migrates to this checkout');
  } finally {
    await db.$client.end();
  }
} finally {
  rmSync(folder, { recursive: true, force: true });
  await resetDatabase(false);
}
process.exit(0);
