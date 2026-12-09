import { getTableName, sql } from 'drizzle-orm';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { migrate } from 'drizzle-orm/pg-core';
import { type DB, getAdminDb, migrateConfig } from '#/db/db';
import { serverVersionRefusal } from '#/db/server-version';
import { syncBulkMarkersTable } from '#/modules/entities/sync-state-db';
import { createDbRoles } from './create-db-roles';

/**
 * The generated migrations, of which the newest side-effects folder alone runs its closing block: the grants and the
 * verify. Each side-effects folder restates every side effect and closes with the rules of its day. An older close
 * would judge the database before the folder that brings it to those rules has run, and its failure would keep every
 * later folder from running.
 */
async function readMigrations() {
  const { verifyTag } = await import('../migrations/99-verify.migration');
  const migrations = readMigrationFiles(migrateConfig);
  const closes = (statement: string) => statement.includes(`[${verifyTag}]`);
  const newest = migrations.findLast((migration) => migration.sql.some(closes));
  return migrations.map((migration) => {
    const close = migration === newest ? -1 : migration.sql.findIndex(closes);
    return close === -1 ? migration : { ...migration, sql: migration.sql.slice(0, close) };
  });
}

/**
 * Opens each migration with a bulk marker row once that table exists: CDC skips a marker-led transaction's writes.
 * @param db - The admin connection: the migrations grant to the roles it owns.
 */
async function runMigrations(db: DB): Promise<void> {
  const markers = `public.${getTableName(syncBulkMarkersTable)}`;
  const migrations = (await readMigrations()).map((migration) => ({
    ...migration,
    sql: [
      `DO $$ BEGIN IF to_regclass('${markers}') IS NOT NULL THEN INSERT INTO ${markers} (label) VALUES ('migrate:${migration.name}'); END IF; END $$`,
      ...migration.sql,
    ],
  }));
  await migrate(migrations, db, migrateConfig);
}

/**
 * Brings the database to this release; every step is idempotent.
 * @param purpose - Names the admin connection in the error thrown when `DATABASE_ADMIN_URL` is missing.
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

  // Imported here: a module the installer fails to load fails this step, inside the caller's error handling.
  announce('Installing job store...');
  const { installJobsSchema } = await import('./install-jobs-schema');
  await installJobsSchema();

  // A restore or the provider can widen the runtime role: reset its grants and fail by name on what grants cannot undo.
  announce('Granting roles and verifying the database...');
  const { runtimeGrantsSql } = await import('../migrations/10-rls.migration');
  const { verifyBlock } = await import('../migrations/99-verify.migration');
  await migrationDb.execute(sql.raw(`${runtimeGrantsSql()}\n${verifyBlock().sql}`));
}
