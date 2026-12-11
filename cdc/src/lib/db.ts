// review status:unreviewed

import { appConfig } from 'shared';
import { resolvePostgresSslCa } from 'shared/service/postgres-tls';
import { createPgConnection, type DB } from '#/db/create-connection';
import { resourceLimits } from '../constants';
import { env } from '../env';

export const sslCa = resolvePostgresSslCa(env.DATABASE_SSL_CA, appConfig.isDeployed);

/** The pool or one of its transactions, narrowed to `execute` for a test's stand-in. */
export type Executor = Pick<DB, 'execute'>;

/**
 * `DATABASE_CDC_URL` is an `admin_role` URL: Scaleway grants REPLICATION to admin users only.
 * The activities table stays append-only through its immutability triggers, not role privileges.
 */
export const cdcDb: DB = createPgConnection(env.DATABASE_CDC_URL, {
  name: 'cdc',
  max: 10,
  sslCa,
  debug: env.DEBUG,
  // A flush locks the product rows it stamps: these timeouts keep a hung or cut-off session from holding them.
  sessionTimeouts: resourceLimits.database,
});
