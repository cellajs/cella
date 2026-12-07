import type { PoolClient } from 'pg';
import { appConfig } from 'shared';
import { resolvePostgresSslCa } from 'shared/service/postgres-tls';
import { createPgConnection, type DB, isPool, type SessionTimeouts } from '#/db/create-connection';
import { migrateSessionTimeouts } from '#/db/migrate-timeouts';
import { env } from '#/env';
import { ambientRequest } from '#/utils/logger';

export type { DB, DbOrTx, Tx } from '#/db/create-connection';

/** The folder of the migration files, and the schema of the table where drizzle records the applied ones. */
export const migrateConfig = { migrationsFolder: 'drizzle', migrationsSchema: 'drizzle-backend' };

/** The CA every connection to PostgreSQL verifies: a deployed mode requires a verified TLS connection to the managed one. */
export const sslCa = resolvePostgresSslCa(env.DATABASE_SSL_CA, appConfig.isDeployed && !env.NODB);

const connect = (connectionString: string, max: number, limits: { sessionTimeouts?: SessionTimeouts; clientDeadlineMs?: number } = {}): DB =>
  createPgConnection(connectionString, { max, sslCa, debug: env.DEBUG, ...limits });

/**
 * The runtime pool's client deadline. The migrate companion takes the API's env and waits as long as the server. Under
 * `singleVM` a folded jobs handler's statement meets it as a request's does: its run fails only once the server stops
 * answering.
 */
const clientDeadlineMs = env.SERVICE === 'migrate' ? undefined : env.DATABASE_CLIENT_DEADLINE_MS;

/** Probes exempt from the NODB throw: `prepared.ts` reads `select`, the pool probe reads `$client`. */
const noDbProbeKeys: ReadonlySet<string | symbol> = new Set(['select', '$client']);

const createNoDbStub = (): DB =>
  new Proxy({} as DB, {
    get(_target, property) {
      if (noDbProbeKeys.has(property)) return undefined;
      throw new Error(`Database access ("${String(property)}") attempted while NODB is set. This process runs without a database connection.`);
    },
  });

/** The runtime pool (RLS-subject `runtime_role`): every request handler and worker query goes through this. */
export const baseDb: DB = env.NODB ? createNoDbStub() : connect(env.DATABASE_URL, env.DATABASE_POOL_MAX, { clientDeadlineMs });

/** Waiting clients relative to pool size (0 = idle, 1 or more = queueing). */
export const dbPoolPressure = (): number => {
  const client: unknown = baseDb.$client;
  if (!isPool(client)) return 0;
  const max = client.options.max;
  return max ? client.waitingCount / max : 0;
};

/**
 * A connection of its own from the runtime pool, for a session that outlives one query, such as a transaction driven
 * statement by statement. The caller ends it with `release(true)`, which destroys it, so no session state goes back to
 * the pool.
 * @param onError - Attached before the connection is handed out: a checked-out client has no error listener, and an
 *   unhandled one ends the process.
 */
export const openDedicatedConnection = async (onError: (error: Error) => void): Promise<PoolClient> => {
  const pool: unknown = baseDb.$client;
  if (!isPool(pool)) throw new Error('A dedicated database connection needs the runtime pg pool');
  const client = await pool.connect();
  client.on('error', onError);
  return client;
};

let adminConnection: DB | undefined;

/**
 * The admin pool, the table owner that bypasses RLS, opened on first use and never at import. It serves no request:
 * a request reads through the runtime pool, a public read under `publicTenantRead`, and Biome refuses this import in
 * `backend/src` outside the files the owner override of `biome.jsonc` lists. The API serves without
 * `DATABASE_ADMIN_URL` when it runs no in-process jobs. Call it where the connection is used: at module scope it
 * throws or opens the pool at import.
 * @param purpose - Names the caller in the error thrown.
 * @throws Inside a request (`ambientRequest`), with NODB set, or without `DATABASE_ADMIN_URL`.
 */
export const getAdminDb = (purpose: string): DB => {
  if (ambientRequest())
    throw new Error(`Admin database access (${purpose}) refused: a request reads through the runtime pool, never the table owner.`);
  if (env.NODB) throw new Error(`Admin database access (${purpose}) attempted while NODB is set.`);
  if (!env.DATABASE_ADMIN_URL) throw new Error(`DATABASE_ADMIN_URL is required for ${purpose}`);
  // The migrate companion bounds every admin statement, so a blocked lock fails the release with a named error.
  adminConnection ??= connect(env.DATABASE_ADMIN_URL, 5, { sessionTimeouts: env.SERVICE === 'migrate' ? migrateSessionTimeouts : undefined });
  return adminConnection;
};

/** Seeds write as admin so RLS never hides what they insert; the same lazy pool as {@link getAdminDb}. */
export const getSeedDb = (): DB => getAdminDb('seeds');
