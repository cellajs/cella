// review:unreviewed

import { appConfig } from 'shared';
import { resolvePostgresSslCa } from 'shared/service/postgres-tls';
import { createPgConnection, type DB } from '#/db/create-pg-connection';
import { resourceLimits } from '../constants';
import { env } from '../env';

export const sslCa = resolvePostgresSslCa(env.DATABASE_SSL_CA, appConfig.isDeployed);

/** Pool or transaction narrowed to `execute` for testability. */
export type Executor = Pick<DB, 'execute'>;

/**
 * Uses `admin_role` because managed Postgres (Scaleway) restricts REPLICATION to admin logins.
 * `activities` stays append-only via immutability triggers, not login privileges.
 */
export const cdcDb: DB = createPgConnection(env.DATABASE_CDC_URL, {
  name: 'cdc',
  max: 10,
  sslCa,
  debug: env.DEBUG,
  // Prevents hung or dropped database connections from holding product row locks.
  sessionTimeouts: resourceLimits.database,
});

const { countTimeoutMs, verifyTimeoutMs } = resourceLimits.syncCounters;

/**
 * Pool of the recounts, with a connection for a rebuild that starts while a verify counts.
 * A count of minutes cannot run on `cdcDb`: the client ends a connection 5 s past its pool's statement timeout.
 */
export const recountDb: DB = createPgConnection(env.DATABASE_CDC_URL, {
  name: 'cdc-recount',
  max: 2,
  sslCa,
  debug: env.DEBUG,
  sessionTimeouts: { ...resourceLimits.database, statementMs: Math.max(countTimeoutMs, verifyTimeoutMs) },
});
