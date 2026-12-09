import '#/lib/tracing';
import { sleep } from 'shared/utils/sleep';
import { env } from '#/env';
import { registerAppCountMetrics } from '#/lib/app-count-metrics';
import { scheduleJobs, validateJobDeclarations, workDeclared } from '#/lib/jobs';
import { getBackendJobs, getBackendQueues, startDaemons } from '#/lib/module';
import { getPgBoss } from '#/lib/pg-boss';
import { baseLog } from '#/lib/pino';
import { registerPostgresMetrics } from '#/lib/postgres-metrics';
import '#/modules.app'; // composition root: registers every backend module, whose jobs and queues this service runs

/** How long the service waits for the migrate companion to install the job store before giving up. */
const installWaitMs = 5 * 60 * 1000;
const installPollMs = 5_000;

function timeUntil(at: Date): string {
  const minutes = Math.max(1, Math.ceil((at.getTime() - Date.now()) / 60_000));
  const [days, hours, mins] = [Math.floor(minutes / 1440), Math.floor((minutes % 1440) / 60), minutes % 60];
  if (days) return `${days}d ${hours}h`;
  return hours ? `${hours}h ${mins}m` : `${mins}m`;
}

/** Starts the supervisor instance, retrying while a companion still installs or upgrades the job store. */
async function startSupervisor() {
  const deadline = Date.now() + installWaitMs;
  for (;;) {
    try {
      return await getPgBoss('supervisor');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const installing = message.includes('not installed') || message.includes('requires migrations');
      if (!installing || Date.now() > deadline) throw error;
      baseLog.warn(`jobs: job store not ready (${message}), retrying in ${installPollMs / 1000}s`);
      await sleep(installPollMs);
    }
  }
}

let stopDaemons: (() => Promise<void>) | undefined;

/**
 * Starts the one service per deployment that runs pg-boss cron and supervision, the declared jobs, the handled queues and
 * the `jobs` daemons. Under `singleVM` it runs inside the API, whose `/health` also covers the jobs.
 */
export async function startJobsService(): Promise<void> {
  const boss = await startSupervisor();
  validateJobDeclarations((cron) => boss.previewSchedule(cron, { count: 1 }));
  await scheduleJobs(boss);
  await workDeclared(boss);
  // The one process per deployment reports the database's statistics and the app's counts.
  registerPostgresMetrics();
  registerAppCountMetrics();
  stopDaemons = await startDaemons('jobs');

  const nextRuns = getBackendJobs()
    .map((job) => ({ name: job.name, at: boss.previewSchedule(job.cron, { count: 1 })[0] }))
    .sort((a, b) => a.at.getTime() - b.at.getTime())
    .map((run) => `${run.name} in ${timeUntil(run.at)}`);
  const queues = getBackendQueues().map((queue) => `${queue.name}${queue.handler ? '' : ' (worked elsewhere)'}`);
  const scheduled = nextRuns.length ? `${nextRuns.length} periodic jobs, next runs: ${nextRuns.join(', ')}` : 'no periodic jobs';
  baseLog.info(`Jobs service: ${scheduled}${queues.length ? `; working queues: ${queues.join(', ')}` : ''}`);
  // `apply_retention()` needs the table owner: without it, no partition is created or dropped and no aged row goes.
  if (!env.DATABASE_ADMIN_URL)
    baseLog.warn('jobs: DATABASE_ADMIN_URL is not set, so the nightly retention job fails and apply_retention() never runs');
}

/** Stops the `jobs` daemons; pg-boss stops with the process that runs the service. */
export async function stopJobsService(): Promise<void> {
  await stopDaemons?.();
}
