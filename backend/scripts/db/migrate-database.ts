// review:unreviewed

import { getTableName, sql } from 'drizzle-orm';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { migrate } from 'drizzle-orm/pg-core';
import { type DbOrTx, getMaintenanceDb, migrateConfig } from '#/db/db';
import { migrateTransactionMs } from '#/db/migrate-timeouts';
import { serverVersionRejection } from '#/db/server-version';
import { syncBulkWritesTable } from '#/modules/entities/sync-state-db';
import { squashedFolder } from '../migrations/baseline';
import { readSideEffects, sideEffectsNamePrefix } from '../migrations/side-effects-file';
import { createDbRoles } from './create-db-roles';

type Migration = ReturnType<typeof readMigrationFiles>[number];

/** Drizzle's list of applied migrations, under its default table name. */
const migrationsTableName = `"${migrateConfig.migrationsSchema}".__drizzle_migrations`;

/**
 * Records a squashed history's baseline as applied in a database that applied the history it replaces. Drizzle knows a
 * migration by its folder name alone, and would run the baseline's `CREATE TABLE`s again.
 * @throws When the database stopped before the newest folder of that history: the release that holds it migrates it first.
 */
async function recordBaseline(db: DbOrTx, baseline: Migration | undefined): Promise<void> {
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
 * The side effects as the last migration, in the transaction of the schema changes they follow.
 * Its first statement drops the record of the side effects it replaces: the one record identifies the SQL the database holds,
 * and SQL that returns to an earlier text runs again.
 */
function sideEffectsMigration(migrationsFolder: string): Migration[] {
  const sideEffects = readSideEffects(migrationsFolder);
  if (!sideEffects) return [];
  const { name, hash } = sideEffects;
  const forget = `DELETE FROM ${migrationsTableName} WHERE starts_with(name, '${sideEffectsNamePrefix}')`;
  return [{ name, hash, bps: true, folderMillis: Date.now(), sql: [forget, ...sideEffects.sql] }];
}

/**
 * Applies the migrations, each opened with a bulk write row once that table exists: CDC skips the writes of a transaction that opens with one.
 * In a transaction, drizzle applies them in a savepoint of it.
 * @param db - The maintenance connection, or a transaction of it: the migrations give privileges to the logins it owns.
 * @param migrationsFolder - Absolute, or relative to the working directory.
 */
export async function runMigrations(db: DbOrTx, migrationsFolder = migrateConfig.migrationsFolder): Promise<void> {
  const local = readMigrationFiles({ ...migrateConfig, migrationsFolder });
  await recordBaseline(db, local[0]);
  const bulkWrites = `public.${getTableName(syncBulkWritesTable)}`;
  const migrations = [...local, ...sideEffectsMigration(migrationsFolder)].map((migration) => ({
    ...migration,
    sql: [
      `DO $$ BEGIN IF to_regclass('${bulkWrites}') IS NOT NULL THEN INSERT INTO ${bulkWrites} (label) VALUES ('migrate:${migration.name}'); END IF; END $$`,
      ...migration.sql,
    ],
  }));
  await migrate(migrations, db, migrateConfig);
}

/**
 * Gives the logins their privileges from none, then reads the catalog against this release's rules and sets a relation's
 * owner, persistence and replica identity where they differ.
 * @param migrationsFolder - Holds the side effects the verify reads its functions and triggers from.
 * @throws Naming every finding of `verifyDatabase` that is left.
 */
export async function grantAndVerify(db: DbOrTx, migrationsFolder = migrateConfig.migrationsFolder): Promise<void> {
  const { runtimePrivilegesSql } = await import('./runtime-privileges');
  const { relationFixSql, verifyDatabase } = await import('./verify-database');
  await db.execute(sql.raw(await runtimePrivilegesSql(db)));
  let findings = await verifyDatabase(db, migrationsFolder);
  // Each locks its table whether or not it changes anything: it runs only on a table that differs, such as a new one.
  const fixes = relationFixSql(findings);
  for (const fix of fixes) await db.execute(sql.raw(fix));
  if (fixes.length) findings = await verifyDatabase(db, migrationsFolder);
  if (findings.length) throw new Error(`Database verification failed: ${findings.join(', ')}`);
}

/** Brings the database to this release; every step is idempotent. */
export async function migrateDatabase(announce: (step: string) => void = () => {}): Promise<void> {
  const migrationDb = getMaintenanceDb('migrations');

  announce('Checking the server version...');
  const { rows } = await migrationDb.execute<{ version: number }>(sql`SELECT current_setting('server_version_num')::int AS version`);
  const rejection = serverVersionRejection(rows[0].version);
  if (rejection) throw new Error(`${rejection}: upgrade the database server before this deploy`);

  announce('Ensuring database logins...');
  await createDbRoles();

  // Imported at the step, as `grantAndVerify` does: a module that fails to load fails its step, inside the caller's error handling.
  // The job store reads no app table, and the verify below reads its privileges.
  announce('Installing job store...');
  const { installJobsSchema } = await import('./install-jobs-schema');
  await installJobsSchema();

  // A finding rolls the migrations back with it: the release that serves keeps the database it runs on.
  await migrationDb.transaction(async (tx) => {
    await tx.execute(sql.raw(`SET LOCAL transaction_timeout = ${migrateTransactionMs}`));
    announce('Running migrations...');
    await runMigrations(tx);
    // A restore or the provider can widen `runtime_role`: reset its privileges and fail by name on what a REVOKE cannot undo.
    announce('Giving the logins their privileges and verifying the database...');
    await grantAndVerify(tx);
  });
}
