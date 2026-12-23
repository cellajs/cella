// review:unreviewed

import { sql } from 'drizzle-orm';
import { PgBoss } from 'pg-boss';
import pc from 'picocolors';
import { appConfig } from 'shared';
import { sleep } from 'shared/utils/sleep';
import { getMaintenanceDb } from '#/db/db';
import { env } from '#/env';
import { createQueues } from '#/lib/jobs';
import { jobsOptions, jobsSchema } from '#/lib/pg-boss';
import '#/modules.app'; // composition root: the queues to create are declared on the modules
import { durationSuffix, timestamp } from '#/utils/console';

/** Ceiling on the wait for the background index builds of a pg-boss upgrade. */
const backgroundMigrationWaitMs = 10 * 60 * 1000;

/** `queue` columns that name a queue's table or fix its shape. */
const ownerOnlyQueueColumns = ['name', 'policy', 'partition', 'table_name'];

/** pg-boss functions the runtime calls; the scheduler runs `create_queue` at every start. */
const runtimeJobFunctions = ['job_now', 'create_queue'];

/**
 * Gives `runtime_role` the privileges it needs on the job store, then checks that it holds nothing more.
 * `runtime_role` only reads `bam`, updates no column of `ownerOnlyQueueColumns` and executes only `runtimeJobFunctions`.
 * @throws When `runtime_role` still holds a privilege the check lists, through PUBLIC or a login it is a member of.
 */
function jobsPrivilegesSql(): string {
  const ownerOnly = `'{${ownerOnlyQueueColumns.join(',')}}'::text[]`;
  const callable = `'{${runtimeJobFunctions.join(',')}}'::text[]`;
  return `DO $$
DECLARE
  queue_columns text;
  widened text[];
BEGIN
  GRANT USAGE ON SCHEMA ${jobsSchema} TO runtime_role;
  REVOKE ALL ON ALL TABLES IN SCHEMA ${jobsSchema} FROM runtime_role;
  GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA ${jobsSchema} TO runtime_role;
  REVOKE INSERT, UPDATE, DELETE ON ${jobsSchema}.bam, ${jobsSchema}.version FROM runtime_role;
  REVOKE UPDATE, DELETE ON ${jobsSchema}.queue FROM runtime_role;
  GRANT UPDATE ON ${jobsSchema}.version TO runtime_role;
  -- Read at grant time, so the columns a pg-boss upgrade adds follow.
  SELECT string_agg(quote_ident(attname), ', ' ORDER BY attnum) INTO queue_columns FROM pg_attribute
  WHERE attrelid = '${jobsSchema}.queue'::regclass AND attnum > 0 AND NOT attisdropped AND attname <> ALL (${ownerOnly});
  EXECUTE format('GRANT UPDATE (%s) ON ${jobsSchema}.queue TO runtime_role', queue_columns);
  GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA ${jobsSchema} TO runtime_role;
  ALTER DEFAULT PRIVILEGES IN SCHEMA ${jobsSchema} REVOKE TRUNCATE ON TABLES FROM runtime_role;
  ALTER DEFAULT PRIVILEGES IN SCHEMA ${jobsSchema} GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO runtime_role;
  ALTER DEFAULT PRIVILEGES IN SCHEMA ${jobsSchema} GRANT USAGE, SELECT ON SEQUENCES TO runtime_role;
  REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA ${jobsSchema} FROM PUBLIC, runtime_role;
  GRANT EXECUTE ON FUNCTION ${jobsSchema}.job_now(), ${jobsSchema}.create_queue(text, jsonb) TO runtime_role;

  widened := ARRAY(
      SELECT e.tbl || ':' || e.priv FROM (VALUES ('bam', 'INSERT'), ('bam', 'UPDATE'), ('bam', 'DELETE'), ('queue', 'DELETE')) AS e(tbl, priv)
      WHERE has_table_privilege('runtime_role', '${jobsSchema}.' || e.tbl, e.priv))
    || ARRAY(
      SELECT 'queue.' || col || ':UPDATE' FROM unnest(${ownerOnly}) AS col
      WHERE has_column_privilege('runtime_role', '${jobsSchema}.queue', col, 'UPDATE'))
    || ARRAY(
      SELECT p.oid::regprocedure::text || ':EXECUTE' FROM pg_proc p
      WHERE p.pronamespace = '${jobsSchema}'::regnamespace AND p.proname <> ALL (${callable})
        AND has_function_privilege('runtime_role', p.oid, 'EXECUTE'));
  IF cardinality(widened) > 0 THEN
    RAISE EXCEPTION 'Job store privileges: runtime_role holds more than the runtime needs: %', array_to_string(widened, ', ');
  END IF;
END $$;
`;
}

/** Waits for pg-boss's background index builds so the owner finishes them, not `runtime_role` later. */
async function waitForBackgroundMigrations(boss: PgBoss): Promise<void> {
  const deadline = Date.now() + backgroundMigrationWaitMs;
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
 * Throws before pg-boss starts as owner over a row `runtime_role` could have written for the owner to run.
 * Such a row is a `bam` command not completed, or a queue whose `table_name` pg-boss would not derive.
 * @throws Naming each command and queue.
 */
async function refuseRuntimeWrittenCommands(): Promise<void> {
  const db = getMaintenanceDb('job store install');
  const { rows: present } = await db.execute<{ installed: boolean }>(sql`SELECT to_regclass(${`${jobsSchema}.bam`}) IS NOT NULL AS installed`);
  if (!present[0]?.installed) return;
  const schema = sql.raw(jobsSchema);
  const { rows } = await db.execute<{ found: string }>(sql`
    SELECT format('bam %s %s (%s, %s)', id, name, status, table_name) AS found FROM ${schema}.bam WHERE status <> 'completed'
    UNION ALL
    SELECT format('queue %s (%s)', name, table_name) FROM ${schema}.queue WHERE table_name !~ '^(job_common|j[0-9a-f]{56})$'`);
  if (!rows.length) return;
  throw new Error(`job store: will not install over rows the owner would run: ${rows.map((row) => row.found).join('; ')}`);
}

/** Installs or upgrades the job store as table owner; runtime processes run pg-boss with `migrate: false`. */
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
    await createQueues(boss);
    await getMaintenanceDb('job store privileges').execute(sql.raw(jobsPrivilegesSql()));
    const queues = (await boss.getQueues()).length;
    console.info(`${timestamp()} ${pc.green('✔')} Job store ready: schema ${jobsSchema}, ${queues} queues${durationSuffix(startedAt)}`);
  } finally {
    await boss.stop({ graceful: true, timeout: 5_000 });
  }
}
