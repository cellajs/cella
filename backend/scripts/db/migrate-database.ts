// review:unreviewed

import { getTableName, sql } from 'drizzle-orm';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { migrate } from 'drizzle-orm/pg-core';
import { type DB, getMaintenanceDb, migrateConfig } from '#/db/db';
import { serverVersionRefusal } from '#/db/server-version';
import { syncBulkWritesTable } from '#/modules/entities/sync-state-db';
import { squashedFolder } from '../migrations/baseline';
import { createDbRoles } from './create-db-roles';

type Migration = ReturnType<typeof readMigrationFiles>[number];

/** Drizzle's list of applied migrations, under its default table name. */
const migrationsTableName = `"${migrateConfig.migrationsSchema}".__drizzle_migrations`;

/**
 * Records a squashed history's baseline as applied in a database that applied the history it replaces. Drizzle knows a
 * migration by its folder name alone, and would run the baseline's `CREATE TABLE`s again.
 * @throws When the database stopped before the newest folder of that history: the release that holds it migrates it first.
 */
async function recordBaseline(db: DB, baseline: Migration | undefined): Promise<void> {
  const squashed = baseline && squashedFolder(baseline.sql[0]);
  if (!squashed) return;
  const { rows: tables } = await db.execute<{ found: boolean }>(sql`SELECT to_regclass(${migrationsTableName}) IS NOT NULL AS found`);
  if (!tables[0].found) return;

  const { rows } = await db.execute<{ name: string | null }>(sql`SELECT name FROM ${sql.raw(migrationsTableName)}`);
  const recorded = new Set(rows.map(({ name }) => name));
  if (recorded.size === 0 || recorded.has(baseline.name)) return;
  if (!recorded.has(squashed)) {
    throw new Error(
      `The migrations start from a baseline of ${squashed}, which this database never applied: migrate it with the release that holds that folder first, or start a local database afresh`,
    );
  }
  await db.execute(
    sql`INSERT INTO ${sql.raw(migrationsTableName)} (hash, created_at, name) VALUES (${baseline.hash}, ${baseline.folderMillis}, ${baseline.name})`,
  );
}

/**
 * Applies the migrations, each opened with a bulk write row once that table exists: CDC skips the writes of a transaction that opens with one.
 * @param db - The maintenance connection: the migrations give privileges to the logins it owns.
 * @param migrationsFolder - Absolute, or relative to the working directory.
 */
export async function runMigrations(db: DB, migrationsFolder = migrateConfig.migrationsFolder): Promise<void> {
  const local = readMigrationFiles({ ...migrateConfig, migrationsFolder });
  await recordBaseline(db, local[0]);
  const bulkWrites = `public.${getTableName(syncBulkWritesTable)}`;
  const migrations = local.map((migration) => ({
    ...migration,
    sql: [
      `DO $$ BEGIN IF to_regclass('${bulkWrites}') IS NOT NULL THEN INSERT INTO ${bulkWrites} (label) VALUES ('migrate:${migration.name}'); END IF; END $$`,
      ...migration.sql,
    ],
  }));
  await migrate(migrations, db, migrateConfig);
}

/**
 * Gives the logins their privileges from none, then reads the catalog against this release's rules.
 * @throws Naming every finding of `verifyDatabase`.
 */
export async function grantAndVerify(db: DB): Promise<void> {
  const { runtimePrivilegesSql } = await import('../migrations/10-rls.migration');
  const { verifyDatabase } = await import('./verify-database');
  await db.execute(sql.raw(runtimePrivilegesSql()));
  const findings = await verifyDatabase(db);
  if (findings.length) throw new Error(`Database verification failed: ${findings.join(', ')}`);
}

/** Brings the database to this release; every step is idempotent. */
export async function migrateDatabase(announce: (step: string) => void = () => {}): Promise<void> {
  const migrationDb = getMaintenanceDb('migrations');

  announce('Checking the server version...');
  const { rows } = await migrationDb.execute<{ version: number }>(sql`SELECT current_setting('server_version_num')::int AS version`);
  const refusal = serverVersionRefusal(rows[0].version);
  if (refusal) throw new Error(`${refusal}: upgrade the database server before this deploy`);

  announce('Ensuring database logins...');
  await createDbRoles();

  announce('Running migrations...');
  await runMigrations(migrationDb);

  // Imported at the step, as `grantAndVerify` does: a module that fails to load fails its step, inside the caller's error handling.
  announce('Installing job store...');
  const { installJobsSchema } = await import('./install-jobs-schema');
  await installJobsSchema();

  // A restore or the provider can widen `runtime_role`: reset its privileges and fail by name on what a REVOKE cannot undo.
  announce('Giving the logins their privileges and verifying the database...');
  await grantAndVerify(migrationDb);
}
