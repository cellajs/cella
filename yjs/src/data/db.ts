// review:unreviewed

import process from 'node:process';
import pg from 'pg';
import { appConfig } from 'shared';
import { resolvePostgresSslCa, verifiedPostgresConnection } from 'shared/service/postgres-tls';
import { createPgConnection, type Tx, transactionOpenedWith } from '#/db/create-pg-connection';
import { withTenantConnection } from '#/db/tenant-connections';
import { tenantTransactionOpening } from '#/db/tenant-transaction-opening';
import { resourceLimits } from '../constants';
import { env } from '../env';

const sslCa = resolvePostgresSslCa(env.DATABASE_SSL_CA, appConfig.isDeployed);

/** Lazily opened Postgres connection pool for the Yjs relay. */
export const db = createPgConnection(env.DATABASE_YJS_URL, {
  name: 'yjs',
  max: env.YJS_DATABASE_POOL_MAX,
  sslCa,
  debug: env.DEBUG,
  sessionTimeouts: resourceLimits.database,
});

/**
 * Runs `fn` inside a tenant-scoped RLS transaction using the tenant's pool share.
 * @throws If `organizationId` is not a UUID or `TenantConnectionsBusyError` on pool wait timeout.
 */
export async function withRlsTx<T>(organizationId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const opening = tenantTransactionOpening(organizationId, false);
  return withTenantConnection(db, organizationId, () => transactionOpenedWith(db, opening, fn));
}

/** `application_name` reported in `pg_stat_activity` for this process's LISTEN connection. */
export const listenerApplicationName = `yjs-log-listener:${process.pid}`;

/** Creates a dedicated Postgres client outside the pool for LISTEN notifications. */
export function createListenerClient(): pg.Client {
  return new pg.Client({
    ...verifiedPostgresConnection(env.DATABASE_YJS_URL, sslCa),
    connectionTimeoutMillis: 10_000,
    keepAlive: true,
    keepAliveInitialDelayMillis: 30_000,
    application_name: listenerApplicationName,
    // Pin search_path to match the connection pool.
    options: '-c search_path=public,pg_temp',
  });
}

/** Closes the Postgres connection pool during shutdown. */
export async function closeDb(): Promise<void> {
  await db.$client.end();
}
