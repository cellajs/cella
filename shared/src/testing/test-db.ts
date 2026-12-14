// review:unreviewed

import process from 'node:process';
import { localDatabaseUrl } from '../local-database.ts';
import { isRecord } from '../utils/as-record.ts';

/** The database a backend test worker owns, by its `VITEST_POOL_ID`, so files in parallel workers never share rows. */
export const testWorkerDatabase = (poolId: number | string) => `backend_worker_${poolId}`;

/** `url` with its database swapped for `database`. */
export const withDatabase = (url: string, database: string) => {
  const next = new URL(url);
  next.pathname = `/${database}`;
  return next.toString();
};

// backend/vitest.config.ts sets `TEST_DB_PER_WORKER`; the main process and the Yjs and CDC tests share `postgres`.
// biome-ignore lint/style/noProcessEnv: read before any env module exists
const poolId = process.env.TEST_DB_PER_WORKER ? process.env.VITEST_POOL_ID : undefined;
export const testDatabaseName = poolId ? testWorkerDatabase(poolId) : 'postgres';

/** The CDC integration tests' own database: they drop the slot, change the publication and empty the books. */
export const cdcTestDatabase = 'cdc_integration';

export const testCdcDatabaseUrl = localDatabaseUrl('test', 'postgres', cdcTestDatabase);
export const testDatabaseUrl = localDatabaseUrl('test', 'postgres', testDatabaseName);
export const testRuntimeDatabaseUrl = localDatabaseUrl('test', 'runtime_role', testDatabaseName);
export const testYjsDatabaseUrl = localDatabaseUrl('test', 'yjs_role', testDatabaseName);
export const testAdminRoleDatabaseUrl = localDatabaseUrl('test', 'admin_role', testDatabaseName);

/** The rows of a raw query result: node-postgres answers a `QueryResult` with `rows`, another driver an array. */
export function getRows<T = Record<string, unknown>>(result: unknown): T[] {
  if (Array.isArray(result)) return result;
  if (isRecord(result) && Array.isArray(result.rows)) return result.rows;
  throw new Error('A query result that is neither an array nor an object with rows');
}
