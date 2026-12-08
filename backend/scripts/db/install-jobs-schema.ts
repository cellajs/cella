import { sql } from 'drizzle-orm';
import { PgBoss } from 'pg-boss';
import pc from 'picocolors';
import { appConfig } from 'shared';
import { sleep } from 'shared/utils/sleep';
import { getAdminDb } from '#/db/db';
import { env } from '#/env';
import { ensureQueues } from '#/lib/jobs';
import { jobsOptions, jobsSchema } from '#/lib/pg-boss';
import '#/modules.app'; // composition root: the queues to create are declared on the modules
import { durationSuffix, timestamp } from '#/utils/console';
import { jobsGrantsSql } from '../migrations/10-jobs.migration';

/** Ceiling for the index builds a pg-boss upgrade runs in the background before this returns. */
const BAM_WAIT_MS = 10 * 60 * 1000;

/** Waits for pg-boss's background index builds (part of a schema upgrade) so the owner finishes them here, not a runtime role later. */
async function waitForBackgroundMigrations(boss: PgBoss): Promise<void> {
  const deadline = Date.now() + BAM_WAIT_MS;
  for (;;) {
    const summary = await boss.getBamStatus();
    const failed = summary.find((row) => row.status === 'failed');
    if (failed) throw new Error(`pg-boss background migration failed: ${JSON.stringify(failed)}`);
    const busy = boss.isBamWorking() || summary.some((row) => row.status === 'pending' || row.status === 'in_progress');
    if (!busy) return;
    if (Date.now() > deadline) throw new Error('pg-boss background migrations did not finish in time');
    await sleep(1000);
  }
}

/**
 * Refuses to start pg-boss over rows the runtime role could have written for the owner to run: a `bam` command not
 * completed, which starting runs, or a queue whose `table_name` is no name pg-boss derives, which an upgrade formats
 * into DDL. The runtime may still insert a queue (`create_queue`), and before the job store grant diet it could write
 * `bam`. A release that timed out waiting also leaves a command, which an operator reads before deleting it.
 * @throws Naming each command and queue.
 */
async function refuseRuntimeWrittenCommands(): Promise<void> {
  const db = getAdminDb('job store install');
  const { rows: present } = await db.execute<{ installed: boolean }>(sql`SELECT to_regclass(${`${jobsSchema}.bam`}) IS NOT NULL AS installed`);
  if (!present[0]?.installed) return;
  const schema = sql.raw(jobsSchema);
  const { rows } = await db.execute<{ found: string }>(sql`
    SELECT format('bam %s %s (%s, %s)', id, name, status, table_name) AS found FROM ${schema}.bam WHERE status <> 'completed'
    UNION ALL
    SELECT format('queue %s (%s)', name, table_name) FROM ${schema}.queue WHERE table_name !~ '^(job_common|j[0-9a-f]{56})$'`);
  if (!rows.length) return;
  throw new Error(`job store: refusing to install over rows the owner would run: ${rows.map((row) => row.found).join('; ')}`);
}

/**
 * Installs or upgrades the job store as the table owner (admin DSN), creates every declared queue,
 * then grants the runtime role: runtime processes only ever need `migrate: false`. Runs
 * after the schema migrations: from the migrate companion and `pnpm seed`. Idempotent.
 */
export async function installJobsSchema(): Promise<void> {
  if (!env.DATABASE_ADMIN_URL) throw new Error('DATABASE_ADMIN_URL is required to install the job store');
  const startedAt = performance.now();
  await refuseRuntimeWrittenCommands();

  const boss = new PgBoss(
    jobsOptions('producer', {
      connectionString: env.DATABASE_ADMIN_URL,
      application_name: `${appConfig.slug}-jobs-install`,
      migrate: true,
      createSchema: true,
      useListenNotify: false,
    }),
  );
  boss.on('error', (err) => console.error(`${timestamp()} [jobs] pg-boss error: ${err.message}`));
  await boss.start();
  try {
    await waitForBackgroundMigrations(boss);
    await ensureQueues(boss);
    await getAdminDb('job store grants').execute(sql.raw(jobsGrantsSql(jobsSchema)));
    const queues = (await boss.getQueues()).length;
    console.info(`${timestamp()} ${pc.green('✔')} Job store ready: schema ${jobsSchema}, ${queues} queues${durationSuffix(startedAt)}`);
  } finally {
    await boss.stop({ graceful: true, timeout: 5_000 });
  }
}
