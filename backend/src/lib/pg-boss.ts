// review status:unreviewed

import { type ConstructorOptions, PgBoss } from 'pg-boss';
import { appConfig } from 'shared';
import { verifiedPostgresConnection } from 'shared/service/postgres-tls';
import { sslCa } from '#/db/db';
import { env } from '#/env';
import { baseLog } from '#/lib/pino';

/** `producer` enqueues, `consumer` also runs handlers, and the one `supervisor` per deployment also runs cron. */
type JobsRole = 'producer' | 'consumer' | 'supervisor';

/** pg-boss schema; tests use their own so the shared test database never touches a development store. */
export const jobsSchema = appConfig.mode === 'test' ? 'pgboss_test' : 'pgboss';

/** A process that listens holds one connection beyond this pool: the DB-DEV-S budget is 5 + 1 per listening process. */
const poolMax: Record<JobsRole, number> = { producer: 2, consumer: 5, supervisor: 5 };

/**
 * pg-boss options on the runtime DSN; the migrate companion installs and upgrades the job store on the admin DSN.
 * `reindex` is off because index rebuilds need the table owner.
 */
export function jobsOptions(role: JobsRole, overrides: Partial<ConstructorOptions> = {}): ConstructorOptions {
  return {
    ...verifiedPostgresConnection(overrides.connectionString ?? env.DATABASE_URL, sslCa),
    application_name: `${appConfig.slug}-jobs-${role}`,
    schema: jobsSchema,
    max: poolMax[role],
    migrate: false,
    createSchema: false,
    supervise: role === 'supervisor',
    schedule: role === 'supervisor',
    useListenNotify: role !== 'producer',
    reindex: false,
    ...overrides,
  };
}

let boss: PgBoss | undefined;

/** The process-wide pg-boss instance, started on first use in the first caller's role. */
export async function getPgBoss(role: JobsRole): Promise<PgBoss> {
  if (boss) return boss;
  const instance = new PgBoss(jobsOptions(role));
  instance.on('error', (err) => baseLog.error('pg-boss error', { err }));
  instance.on('warning', (warning) => baseLog.warn(`pg-boss warning: ${warning.message}`, { data: warning.data }));
  await instance.start();
  boss = instance;
  return instance;
}

/** Stops the pg-boss instance; handlers finish their current jobs first. */
export async function stopPgBoss(): Promise<void> {
  if (!boss) return;
  const instance = boss;
  boss = undefined;
  await instance.stop({ graceful: true, timeout: 8_000 });
}
