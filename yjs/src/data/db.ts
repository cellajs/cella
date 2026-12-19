// review:unreviewed

import process from 'node:process';
import pg from 'pg';
import { appConfig } from 'shared';
import { resolvePostgresSslCa, verifiedPostgresConnection } from 'shared/service/postgres-tls';
import { createPgConnection, type Tx, transactionOpenedWith } from '#/db/create-connection';
import { withTenantConnection } from '#/db/tenant-connections';
import { tenantTransactionOpening } from '#/db/tenant-transaction-opening';
import { resourceLimits } from '../constants';
import { env } from '../env';

// A deployed mode requires the provisioned RDB CA, so the TLS connection is always verified.
const sslCa = resolvePostgresSslCa(env.DATABASE_SSL_CA, appConfig.isDeployed);

/** The relay's pool, which opens on its first query. */
export const db = createPgConnection(env.DATABASE_YJS_URL, {
  name: 'yjs',
  max: env.YJS_DATABASE_POOL_MAX,
  sslCa,
  debug: env.DEBUG,
  sessionTimeouts: resourceLimits.database,
});

/** `includeDeleted` lets RLS show soft-deleted rows too. */
interface RlsOptions {
  includeDeleted?: boolean;
}

/**
 * Runs `fn` in a transaction with its tenant set, a setting local to the transaction that never leaks to the pool.
 * A tenant that holds its part of the pool waits for one of its own transactions to end.
 * @throws A tenant id outside the id alphabet, before a connection is taken.
 * @throws TenantConnectionsBusyError when that wait passes the connect deadline.
 */
export async function withRlsTx<T>(tenantId: string, fn: (tx: Tx) => Promise<T>, { includeDeleted = false }: RlsOptions = {}): Promise<T> {
  const opening = tenantTransactionOpening({ tenantId, includeDeleted }, false);
  return withTenantConnection(db, tenantId, () => transactionOpenedWith(db, opening, fn));
}

/** The log listener connection's name in `pg_stat_activity`, one per relay process. */
export const listenerApplicationName = `yjs-log-listener:${process.pid}`;

/** A connection outside the pool for the log listener: LISTEN belongs to one session. */
export function createListenerClient(): pg.Client {
  return new pg.Client({
    ...verifiedPostgresConnection(env.DATABASE_YJS_URL, sslCa),
    connectionTimeoutMillis: 10_000,
    keepAlive: true,
    keepAliveInitialDelayMillis: 30_000,
    application_name: listenerApplicationName,
    // As the pool pins it: a provider's login takes no default of its own from a release.
    options: '-c search_path=public,pg_temp',
  });
}

/** Ends the pool once its connections are released: the last step of the relay's shutdown. */
export async function closeDb(): Promise<void> {
  await db.$client.end();
}
