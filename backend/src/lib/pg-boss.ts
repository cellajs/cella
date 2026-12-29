// review:unreviewed

import { type ConstructorOptions, PgBoss } from 'pg-boss';
import { appConfig } from 'shared';
import { verifiedPostgresConnection } from 'shared/service/postgres-tls';
import { sslCa } from '#/db/db';
import { env } from '#/env';
import { baseLog } from '#/lib/pino';

/** `producer` enqueues; the one `supervisor` per deployment also runs cron and every queue's handler. */
type JobsRole = 'producer' | 'supervisor';

/** pg-boss schema; tests use their own so the shared test database never touches a development store. */
export const jobsSchema = appConfig.mode === 'test' ? 'pgboss_test' : 'pgboss';

/** The supervisor listens and holds one connection beyond this pool: the DB-DEV-S budget is 5 + 1. */
const poolMax: Record<JobsRole, number> = { producer: 2, supervisor: 5 };

/**
 * pg-boss options on the runtime DSN; the migrate companion installs and upgrades the job store on the maintenance DSN.
 * `reindex` is off because index rebuilds need the table owner.
 */
export function jobsOptions(role: JobsRole, overrides: Partial<ConstructorOptions> = {}): ConstructorOptions {
  const supervisor = role === 'supervisor';
  return {
    ...verifiedPostgresConnection(overrides.connectionString ?? env.DATABASE_URL, sslCa),
    application_name: `${appConfig.slug}-jobs-${role}`,
    schema: jobsSchema,
    max: poolMax[role],
    migrate: false,
    createSchema: false,
    supervise: supervisor,
    schedule: supervisor,
    useListenNotify: supervisor,
    reindex: false,
    // `inJobSpan` already opens each job's span: a second one would count a failed job twice.
    openTelemetry: { enabled: false },
    ...overrides,
  };
}

const instances = new Map<JobsRole, Promise<PgBoss>>();

/**
 * The process's pg-boss instance for a role, started on first use; a failed start is tried again at the next call.
 * A producer shares the supervisor this process runs, and never stands in for one: it runs no cron and no handler.
 */
export function getPgBoss(role: JobsRole): Promise<PgBoss> {
  const shared = role === 'producer' ? instances.get('supervisor') : undefined;
  const running = instances.get(role) ?? shared;
  if (running) return running;
  const started = startPgBoss(role).catch((err) => {
    instances.delete(role);
    throw err;
  });
  instances.set(role, started);
  return started;
}

async function startPgBoss(role: JobsRole): Promise<PgBoss> {
  const instance = new PgBoss(jobsOptions(role));
  instance.on('error', (err) => baseLog.error('pg-boss error', { err }));
  instance.on('warning', (warning) => baseLog.warn(`pg-boss warning: ${warning.message}`, { data: warning.data }));
  await instance.start();
  return instance;
}

/** Stops the process's pg-boss instances; handlers finish their current jobs first. */
export async function stopPgBoss(): Promise<void> {
  const running = [...instances.values()];
  instances.clear();
  await Promise.all(running.map(async (instance) => (await instance).stop({ graceful: true, timeout: 8_000 })));
}
