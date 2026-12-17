// review:unreviewed

import { sql } from 'drizzle-orm';
import { baseDb } from '#/db/db';
import type { HealthComponent } from '#/lib/health-grades';
import { jobsSchema } from '#/lib/pg-boss';

/** The supervisor stamps `cron_on` every half minute; older than this and no process is scheduling. */
const cronStaleMs = 5 * 60 * 1000;

/** Due jobs of one queue that count as a backlog: pg-boss warns above the same number. */
const backlogSize = 10_000;

interface JobsQueueHealth extends Record<string, unknown> {
  name: string;
  /** Jobs that wait past their start; one scheduled for later is no backlog. */
  queued: number;
  /** Whether the last job that ended failed, its retries included. */
  lastRunFailed: boolean;
}

interface JobsHealthSnapshot {
  installed: boolean;
  schema: string;
  cronOn: string | null;
  cronAgeMs: number | null;
  queues: JobsQueueHealth[];
}

/** Reads the job store without the jobs service; a schema absent before the first migrate reads as not installed. */
export async function readJobsHealth(): Promise<JobsHealthSnapshot> {
  const schema = sql.raw(jobsSchema);
  const empty: JobsHealthSnapshot = { installed: false, schema: jobsSchema, cronOn: null, cronAgeMs: null, queues: [] };

  const { rows: versions } = await baseDb.execute<{ cron_on: Date | null }>(sql`
    SELECT v.cron_on FROM pg_namespace n
    LEFT JOIN LATERAL (SELECT cron_on FROM ${schema}.version LIMIT 1) v ON true
    WHERE n.nspname = ${jobsSchema}`);
  const version = versions[0];
  if (!version) return empty;

  const { rows: queues } = await baseDb.execute<JobsQueueHealth>(sql`
    SELECT q.name, COALESCE(j.queued, 0)::int AS queued, COALESCE(j.last_run = 'failed', false) AS "lastRunFailed"
    FROM ${schema}.queue q
    LEFT JOIN (
      SELECT name,
        count(*) FILTER (WHERE state < 'active' AND start_after <= now()) AS queued,
        (array_agg(state ORDER BY completed_on DESC) FILTER (WHERE state IN ('completed', 'failed')))[1] AS last_run
      FROM ${schema}.job GROUP BY name
    ) j ON j.name = q.name
    WHERE q.name NOT LIKE '\\_\\_pgboss\\_\\_%'
    ORDER BY q.name`);

  const cronOn = version.cron_on ? new Date(version.cron_on) : null;
  return {
    installed: true,
    schema: jobsSchema,
    cronOn: cronOn?.toISOString() ?? null,
    cronAgeMs: cronOn ? Date.now() - cronOn.getTime() : null,
    queues,
  };
}

/**
 * Grades the store, never unhealthy: jobs tolerate minutes of delay, and a cutover must not wait on them.
 * @param cronJobs - The declared cron jobs, whose last run counts; without one, a stale scheduler does not degrade the store.
 * The last run of any other queue does not count: its job can fail on what a user put in it.
 */
export function gradeJobs(snapshot: JobsHealthSnapshot, cronJobs: readonly string[]): HealthComponent {
  if (!snapshot.installed) {
    return {
      status: 'degraded',
      checkedVia: 'local',
      reason: 'jobs_not_installed',
      details: { schema: snapshot.schema, queues: [] },
    };
  }
  const reasons: string[] = [];
  if (cronJobs.length > 0 && (snapshot.cronAgeMs === null || snapshot.cronAgeMs > cronStaleMs)) reasons.push('cron_stale');
  if (snapshot.queues.some(({ queued }) => queued > backlogSize)) reasons.push('queue_backlog');
  if (snapshot.queues.some(({ name, lastRunFailed }) => lastRunFailed && cronJobs.includes(name))) reasons.push('cron_job_failed');
  return {
    status: reasons.length ? 'degraded' : 'healthy',
    checkedVia: 'local',
    ageMs: snapshot.cronAgeMs,
    reason: reasons.length ? reasons.join(',') : undefined,
    details: { schema: snapshot.schema, cronOn: snapshot.cronOn, queues: snapshot.queues },
  };
}
