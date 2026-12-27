// review:unreviewed

import type { PoolClient } from 'pg';
import { appConfig } from 'shared';
import { resolvePostgresSslCa } from 'shared/service/postgres-tls';
import { isPool } from 'shared/telemetry/pool-metrics';
import { createPgConnection, type DB, type SessionTimeouts, validateLogin } from '#/db/create-pg-connection';
import { migrateSessionTimeouts } from '#/db/migrate-timeouts';
import { tenantWaitingCount } from '#/db/tenant-connections';
import { env } from '#/env';
import { ambientRequest } from '#/utils/logger';

export type { DB, DbOrTx, Tx } from '#/db/create-pg-connection';

/** Drizzle's migration folder, and the schema of its table of applied migrations. */
export const migrateConfig = { migrationsFolder: 'drizzle', migrationsSchema: 'drizzle-backend' };

/** The CA every connection to PostgreSQL verifies; a deployed mode requires verified TLS. */
export const sslCa = resolvePostgresSslCa(env.DATABASE_SSL_CA, appConfig.isDeployed && !env.NODB);

const connect = (connectionString: string, max: number, sessionTimeouts?: SessionTimeouts): DB =>
  createPgConnection(connectionString, { max, sslCa, debug: env.DEBUG, sessionTimeouts });

/** One value bounds a runtime statement, its wait for a lock and a transaction left idle. Work that runs longer goes through the maintenance pool. */
const runtimeTimeoutMs = env.DATABASE_STATEMENT_TIMEOUT_MS;
const runtimeTimeouts: SessionTimeouts | undefined = runtimeTimeoutMs
  ? { lockMs: runtimeTimeoutMs, statementMs: runtimeTimeoutMs, idleInTransactionMs: runtimeTimeoutMs }
  : undefined;

/** Probes exempt from the NODB throw: `prepared.ts` reads `select`, the pool probe reads `$client`. */
const noDbProbeKeys: ReadonlySet<string | symbol> = new Set(['select', '$client']);

const createNoDbStub = (): DB =>
  new Proxy({} as DB, {
    get(_target, property) {
      if (noDbProbeKeys.has(property)) return undefined;
      throw new Error(`Database access ("${String(property)}") attempted while NODB is set. This process runs without a database connection.`);
    },
  });

/** The runtime pool (RLS-subject `runtime_role`): every request handler and service query goes through this. */
export const baseDb: DB = env.NODB ? createNoDbStub() : connect(env.DATABASE_URL, env.DATABASE_POOL_MAX, runtimeTimeouts);

/** @throws When the database does not respond, or the runtime pool signs in as a login other than `runtime_role`. */
export const validateRuntimeLogin = () => validateLogin(baseDb, 'runtime_role');

/** Queries waiting for a connection and transactions waiting for their tenant's turn, relative to pool size (0 = idle, 1 or more = queueing). */
export const dbPoolPressure = (): number => {
  const client: unknown = baseDb.$client;
  if (!isPool(client)) return 0;
  const max = client.options.max;
  return max ? (client.waitingCount + tenantWaitingCount(baseDb)) / max : 0;
};

/**
 * A runtime-pool connection that outlives one query; `release(true)` must end it: no session state returns to the pool.
 * @param onError - Attached before hand-out: an unhandled error on a checked-out client ends the process.
 */
export const openDedicatedConnection = async (onError: (error: Error) => void): Promise<PoolClient> => {
  const pool = baseDb.$client;
  if (!isPool(pool)) throw new Error('A dedicated database connection needs the runtime pg pool');
  const client = await pool.connect();
  client.on('error', onError);
  return client;
};

let maintenanceConnection: DB | undefined;

/**
 * Table-owner pool that bypasses RLS; visitor reads in requests must use `visitorTenantRead`.
 * Call at the point of use (not module scope) because processes without jobs may lack `DATABASE_ADMIN_URL`.
 * Biome rejects imports outside the owner override list in `biome.jsonc`.
 * @param purpose - Identifies the caller in thrown errors.
 * @param sessionTimeouts - First call's timeouts hold for the process; migrate bounds statements to fail fast on blocked locks.
 * @throws Inside a request (`ambientRequest`), with NODB set, or without `DATABASE_ADMIN_URL`.
 */
export const getMaintenanceDb = (purpose: string, sessionTimeouts = env.SERVICE === 'migrate' ? migrateSessionTimeouts : undefined): DB => {
  if (ambientRequest())
    throw new Error(`Maintenance database access (${purpose}) rejected: a request reads through the runtime pool, never the table owner.`);
  if (env.NODB) throw new Error(`Maintenance database access (${purpose}) attempted while NODB is set.`);
  if (!env.DATABASE_ADMIN_URL) throw new Error(`DATABASE_ADMIN_URL is required for ${purpose}`);
  maintenanceConnection ??= connect(env.DATABASE_ADMIN_URL, 5, sessionTimeouts);
  return maintenanceConnection;
};

/** The maintenance pool for seeds: RLS never hides what they insert. */
export const getSeedDb = (): DB => getMaintenanceDb('seeds');
