// review:unreviewed

import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getTableName } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { cdcTestDatabase, testDatabaseUrl, testWorkerDatabase, withDatabase } from 'shared/testing/test-db';
import type { TestProject } from 'vitest/node';
import { serverVersionRejection } from '#/db/server-version';
import { ident, literal } from '#/db/sql-objects';
import { crossMark, startSpinner, succeedSpinner } from '#/utils/console';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** Arbitrary advisory lock key shared by every backend test run against the test database. */
const testRunLockKey = 7_365_224;
// Resolve from __dirname so Vitest workspace cwd does not affect migration lookup.
const migrationsFolder = path.resolve(__dirname, '../drizzle');
const resetHint = '   Reset the test volume: `pnpm docker:test:reset && pnpm docker:test`, then run tests again.\n';
/** Postgres codes for a duplicate column, table and object. */
const alreadyExistsCodes = new Set(['42701', '42P07', '42710']);

/**
 * Provisions the RLS logins, then migrates the test databases as a release does; nothing repairs the catalog a migration
 * produced. An app's sign-in method checks then take the test federation, which its config may not declare.
 */
export default async function globalSetup(project: TestProject) {
  if (!testDatabaseUrl) {
    console.error(`\n${crossMark}  Backend tests require a database: DATABASE_URL not set`);
    console.error('   Run `pnpm docker:test` (or `pnpm dev`) to start Postgres, then run tests again.\n');
    process.exit(1);
  }

  const client = new pg.Client({ connectionString: testDatabaseUrl });

  let versionNum: number;
  try {
    await client.connect();
    const { rows } = await client.query<{ version: number }>(`SELECT current_setting('server_version_num')::int AS version`);
    versionNum = rows[0].version;
    await client.end();
  } catch (error) {
    console.error(`\n${crossMark}  Backend tests require Postgres but cannot connect`);
    console.error(`   DATABASE_URL: ${testDatabaseUrl}`);
    console.error('   Run `pnpm docker:test` (or `pnpm dev`) to start Postgres, then run tests again.\n');
    process.exit(1);
  }

  const rejection = serverVersionRejection(versionNum);
  if (rejection) {
    console.error(`\n${crossMark}  ${rejection}: the test database runs an image older than backend/db/Dockerfile`);
    console.error('   Run `pnpm docker:test`, which rebuilds it, then run tests again.\n');
    process.exit(1);
  }

  // Runs share one test database and truncate each other's rows: a run holds an advisory lock until its teardown.
  const lockClient = new pg.Client({ connectionString: testDatabaseUrl });
  await lockClient.connect();
  const { rows: locked } = await lockClient.query<{ acquired: boolean }>('SELECT pg_try_advisory_lock($1) AS acquired', [testRunLockKey]);
  if (!locked[0]?.acquired) {
    console.info('Another backend test run is using the test database; waiting for it to finish...');
    await lockClient.query('SELECT pg_advisory_lock($1)', [testRunLockKey]);
  }

  const pool = new pg.Pool({ connectionString: testDatabaseUrl });

  // Logins first: the migrations and the GRANT statements fail without them.
  // `admin_role` lacks BYPASSRLS: Scaleway cannot give it, and the suite must prove the owner-bypass path.
  await pool.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'runtime_role') THEN
        CREATE ROLE runtime_role WITH LOGIN PASSWORD 'dev_password';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yjs_role') THEN
        CREATE ROLE yjs_role WITH LOGIN PASSWORD 'dev_password';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'admin_role') THEN
        CREATE ROLE admin_role WITH LOGIN PASSWORD 'dev_password';
      ELSE
        ALTER ROLE admin_role NOBYPASSRLS;
      END IF;
    END $$;
  `);

  // A database per test worker (tests/setup.ts), plus one for the CDC tests, which drop their database's slot.
  const workers = Number(project.config.maxWorkers || project.globalConfig.maxWorkers) || os.availableParallelism();
  const workerDatabases = [...Array.from({ length: workers }, (_, i) => testWorkerDatabase(i + 1)), cdcTestDatabase];
  const { rows: existing } = await pool.query<{ datname: string }>('SELECT datname FROM pg_database WHERE datname = ANY($1)', [workerDatabases]);
  for (const database of workerDatabases) {
    if (!existing.some((row) => row.datname === database)) await pool.query(`CREATE DATABASE "${database}"`);
  }
  await pool.end();

  const spinner = startSpinner('Running database migrations...');

  const urls = [testDatabaseUrl, ...workerDatabases.map((database) => withDatabase(testDatabaseUrl, database))];
  try {
    const step = await importMigrationStep(project.config.env);
    const federationSql = await testFederationChecksSql();
    await Promise.all(urls.map((url) => prepareDatabase(url, step, federationSql)));
    succeedSpinner('Migrations complete');
  } catch (error) {
    spinner.fail('Migration failed');
    console.error(error);
    // Applied migrations are tracked by folder name: one applied under another name runs again.
    if (alreadyExistsCodes.has(postgresErrorCode(error) ?? '')) {
      console.error(`\n${crossMark}  A migration ran again on a test database that already holds what it creates`);
      console.error(resetHint);
    }
    process.exit(1);
  }

  // Closing the session releases the lock for the next waiting run.
  return async () => {
    await lockClient.end();
  };
}

/** The Postgres error code of a failed query: the driver's error sits under the ORM's as `cause`. */
function postgresErrorCode(error: unknown): string | undefined {
  for (let current = error; current instanceof Error; current = current.cause) {
    if ('code' in current && typeof current.code === 'string') return current.code;
  }
  return undefined;
}

/**
 * Imports the release's migration step under the env vitest gives the backend's test workers, which its modules read
 * as they load. The env goes back after: the workers of the other projects start from this process's env.
 */
async function importMigrationStep(env: Partial<NodeJS.ProcessEnv>) {
  const before = { ...process.env };
  Object.assign(process.env, env);
  try {
    return await import('../scripts/db/migrate-database');
  } finally {
    for (const key of Object.keys(env)) {
      const value = before[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

/** Drops the `test_` functions a stopped run left in public, with their triggers: the verify reports a function no side effect creates. */
const dropTestFunctions = `DO $$ DECLARE fn regprocedure; BEGIN
  FOR fn IN SELECT p.oid::regprocedure FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND starts_with(p.proname, 'test_') LOOP
    EXECUTE format('DROP FUNCTION %s CASCADE', fn);
  END LOOP;
END $$`;

/**
 * SQL that adds the test federation to each sign-in method check, which lists the federations of the config the
 * migrations were generated from; empty when that config declares it. Loads `shared` after the migration step, under the workers' env.
 */
async function testFederationChecksSql(): Promise<string> {
  const { appConfig } = await import('shared');
  const { testFederationKey } = await import('./fixtures');
  if (testFederationKey in appConfig.federations) return '';

  const { knownAuthMethods } = await import('#/modules/auth/core/auth-methods');
  const { sessionsTable } = await import('#/modules/auth/core/sessions/sessions-db');
  const { tokensTable } = await import('#/modules/auth/core/tokens/tokens-db');
  const methods = [...knownAuthMethods, testFederationKey].map(literal).join(', ');
  return [sessionsTable, tokensTable]
    .map((table) => {
      const tableName = getTableName(table);
      const column = table.authMethod.name;
      const check = ident(`${tableName}_${column}_check`);
      return `ALTER TABLE ${ident(tableName)} DROP CONSTRAINT ${check}, ADD CONSTRAINT ${check} CHECK (${ident(column)} IN (${methods}))`;
    })
    .join('; ');
}

/** Migrates one test database, then gives the logins their privileges and verifies it as a release does. */
async function prepareDatabase(
  url: string,
  { runMigrations, grantAndVerify }: Awaited<ReturnType<typeof importMigrationStep>>,
  federationSql: string,
) {
  const pool = new pg.Pool({ connectionString: url });
  try {
    await pool.query('GRANT USAGE ON SCHEMA public TO runtime_role, yjs_role; GRANT ALL ON SCHEMA public TO admin_role;');
    await pool.query(dropTestFunctions);
    const db = drizzle({ client: pool });
    await runMigrations(db, migrationsFolder);
    await grantAndVerify(db, migrationsFolder);
    if (federationSql) await pool.query(federationSql);
  } finally {
    await pool.end();
  }
}
