import process from 'node:process';
import pg from 'pg';
import { appConfig } from 'shared';
import { resolvePostgresSslCa, verifiedPostgresConnection } from 'shared/service/postgres-tls';
import { createPgConnection, type Tx, transactionOpenedWith } from '#/db/create-connection';
import { tenantTransactionOpening } from '#/db/tenant-transaction-opening';
import { env } from '../env';

// A deployed mode requires the provisioned RDB CA, so the TLS connection is always verified.
const sslCa = resolvePostgresSslCa(env.DATABASE_SSL_CA, appConfig.isDeployed && !env.NODB);

/** The relay's own login, `yjs_role`, on the runtime URL's server; a local stack without its password uses the runtime role. */
function relayDatabaseUrl(): string {
  if (!env.DATABASE_YJS_ROLE_PASSWORD) return env.DATABASE_URL;
  const url = new URL(env.DATABASE_URL);
  url.username = 'yjs_role';
  url.password = env.DATABASE_YJS_ROLE_PASSWORD;
  return url.toString();
}

const databaseUrl = relayDatabaseUrl();

/** The pool opens lazily on first query, so unconditional construction is safe under NODB. */
export const db = createPgConnection(databaseUrl, { name: 'yjs', max: env.YJS_DATABASE_POOL_MAX, sslCa, debug: env.DEBUG });

/** What a relay transaction may read beyond live rows: `includeDeleted` lets RLS show soft-deleted rows too. */
interface RlsOptions {
  includeDeleted?: boolean;
}

/**
 * Runs `fn` in a transaction that opens with the tenant RLS context, as the API's tenant transactions do: set
 * transaction-local, so pooled connections never leak context.
 * @throws A tenant id outside the id alphabet, before a connection is taken.
 */
export async function withRlsTx<T>(tenantId: string, fn: (tx: Tx) => Promise<T>, { includeDeleted = false }: RlsOptions = {}): Promise<T> {
  return transactionOpenedWith(db, tenantTransactionOpening({ tenantId, includeDeleted }, false), fn);
}

/** The name the log listener's connection carries in `pg_stat_activity`: one per relay process. */
export const listenerApplicationName = `yjs-log-listener:${process.pid}`;

/**
 * One connection outside the pool, on the pool's URL and TLS, for the log listener: LISTEN belongs to a session, and a
 * pooled connection goes back to the pool. TCP keepalive ends it when the peer or a middlebox drops it while idle.
 */
export function createListenerClient(): pg.Client {
  return new pg.Client({
    ...verifiedPostgresConnection(databaseUrl, sslCa),
    connectionTimeoutMillis: 10_000,
    keepAlive: true,
    keepAliveInitialDelayMillis: 30_000,
    application_name: listenerApplicationName,
  });
}

/** Ends the pool once its connections are released: the last step of the relay's shutdown. */
export async function closeDb(): Promise<void> {
  await db.$client.end();
}
