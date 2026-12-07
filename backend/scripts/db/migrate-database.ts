import { getTableName, sql } from 'drizzle-orm';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { migrate } from 'drizzle-orm/pg-core';
import { type DB, getAdminDb, migrateConfig } from '#/db/db';
import { serverVersionRefusal } from '#/db/server-version';
import { syncBulkMarkersTable } from '#/modules/entities/sync-state-db';
import { createDbRoles } from './create-db-roles';

/**
 * Applies the pending migrations, each opening with a bulk marker row: drizzle runs every pending one in one
 * transaction, and the CDC worker records none of the writes of a transaction whose first change is that row and
 * rebuilds its books at the commit. A backfill of any size passes, and clients see its rows by one refetch. A migration
 * that runs before the marker table exists writes none. The file hashes drizzle stores stay those of the files.
 * @param db - The admin connection: the migrations grant to the roles it owns.
 */
async function runMigrations(db: DB): Promise<void> {
  const markers = `public.${getTableName(syncBulkMarkersTable)}`;
  const migrations = readMigrationFiles(migrateConfig).map((migration) => ({
    ...migration,
    sql: [
      `DO $$ BEGIN IF to_regclass('${markers}') IS NOT NULL THEN INSERT INTO ${markers} (label) VALUES ('migrate:${migration.name}'); END IF; END $$`,
      ...migration.sql,
    ],
  }));
  await migrate(migrations, db, migrateConfig);
}

/**
 * Brings the database to this release: a check of the server's version, the roles the migrations grant to, the schema
 * migrations, the job store, then the grants and the verify of the side-effect migration once more, in that order. A
 * step added here reaches the migrate companion (`SERVICE=migrate`, which `pnpm migrate` and `pnpm dev` start) and
 * `pnpm seed`, which both run this sequence. Every step is idempotent.
 * @param purpose - Names the admin connection in the error thrown when `DATABASE_ADMIN_URL` is missing.
 * @param announce - Receives a line naming each step before it runs.
 */
export async function migrateDatabase(purpose: string, announce: (step: string) => void = () => {}): Promise<void> {
  const migrationDb = getAdminDb(purpose);

  announce('Checking the server version...');
  const { rows } = await migrationDb.execute<{ version: number }>(sql`SELECT current_setting('server_version_num')::int AS version`);
  const refusal = serverVersionRefusal(rows[0].version);
  if (refusal) throw new Error(`${refusal}: upgrade the database server before this deploy`);

  announce('Ensuring DB roles...');
  await createDbRoles();

  announce('Running migrations...');
  await runMigrations(migrationDb);

  // The job store (pg-boss) is installed and upgraded here as the table owner; runtime processes never migrate it.
  // Its installer loads every module for the queues they declare: imported at this step, a module that fails to load
  // fails the step, inside the caller's error handling.
  announce('Installing job store...');
  const { installJobsSchema } = await import('./install-jobs-schema');
  await installJobsSchema();

  // A restore or the provider widens the runtime role between side-effect changes: its table grants end here, and what
  // a grant cannot take back fails the release by name.
  announce('Granting roles and verifying the database...');
  const { runtimeGrantsSql } = await import('../migrations/10-rls.migration');
  const { verifyBlock } = await import('../migrations/99-verify.migration');
  await migrationDb.execute(sql.raw(`${runtimeGrantsSql()}\n${verifyBlock().sql}`));
}
