import { getTableName, sql } from 'drizzle-orm';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { migrate } from 'drizzle-orm/pg-core';
import { type DB, getAdminDb, migrateConfig } from '#/db/db';
import { serverVersionRefusal } from '#/db/server-version';
import { syncBulkMarkersTable } from '#/modules/entities/sync-state-db';
import { createDbRoles } from './create-db-roles';

/** Tags the closing block an older side-effects folder ends with: its grants and its verify. */
const closingTag = '[verify_side_effects]';

/**
 * The generated migrations, each side-effects folder cut before its closing block: the grants and the verify run once,
 * at the end of a release, with the rules of that release.
 */
function readMigrations(migrationsFolder: string) {
  return readMigrationFiles({ ...migrateConfig, migrationsFolder }).map((migration) => {
    const close = migration.sql.findIndex((statement) => statement.includes(closingTag));
    return close === -1 ? migration : { ...migration, sql: migration.sql.slice(0, close) };
  });
}

/**
 * Applies the migrations, each opened with a bulk marker row once that table exists: CDC skips a marker-led transaction's writes.
 * @param db - The admin connection: the migrations grant to the roles it owns.
 * @param migrationsFolder - Absolute, or relative to the working directory.
 */
export async function runMigrations(db: DB, migrationsFolder = migrateConfig.migrationsFolder): Promise<void> {
  const markers = `public.${getTableName(syncBulkMarkersTable)}`;
  const migrations = readMigrations(migrationsFolder).map((migration) => ({
    ...migration,
    sql: [
      `DO $$ BEGIN IF to_regclass('${markers}') IS NOT NULL THEN INSERT INTO ${markers} (label) VALUES ('migrate:${migration.name}'); END IF; END $$`,
      ...migration.sql,
    ],
  }));
  await migrate(migrations, db, migrateConfig);
}

/**
 * Grants the logins their privileges from none, then reads the catalog against this release's rules.
 * @throws Naming every finding of `verifyDatabase`.
 */
export async function grantAndVerify(db: DB): Promise<void> {
  const { runtimeGrantsSql } = await import('../migrations/10-rls.migration');
  const { verifyDatabase } = await import('./verify-database');
  await db.execute(sql.raw(runtimeGrantsSql()));
  const findings = await verifyDatabase(db);
  if (findings.length) throw new Error(`Database verification failed: ${findings.join(', ')}`);
}

/** Brings the database to this release; every step is idempotent. */
export async function migrateDatabase(announce: (step: string) => void = () => {}): Promise<void> {
  const migrationDb = getAdminDb('migrations');

  announce('Checking the server version...');
  const { rows } = await migrationDb.execute<{ version: number }>(sql`SELECT current_setting('server_version_num')::int AS version`);
  const refusal = serverVersionRefusal(rows[0].version);
  if (refusal) throw new Error(`${refusal}: upgrade the database server before this deploy`);

  announce('Ensuring DB roles...');
  await createDbRoles();

  announce('Running migrations...');
  await runMigrations(migrationDb);

  // Imported at the step, as `grantAndVerify` does: a module that fails to load fails its step, inside the caller's error handling.
  announce('Installing job store...');
  const { installJobsSchema } = await import('./install-jobs-schema');
  await installJobsSchema();

  // A restore or the provider can widen the runtime role: reset its grants and fail by name on what grants cannot undo.
  announce('Granting roles and verifying the database...');
  await grantAndVerify(migrationDb);
}
