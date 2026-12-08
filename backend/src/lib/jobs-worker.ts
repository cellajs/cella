import '#/lib/tracing';
import { serve } from '@hono/node-server';
import { appConfig } from 'shared';
import { listenHost } from 'shared/service/listen-host';
import { waitForBackend } from 'shared/service/wait-for-backend';
import { setupGracefulShutdown } from 'shared/service/worker-lifecycle';
import { sleep } from 'shared/utils/sleep';
import { env } from '#/env';
import { registerAppCountMetrics } from '#/lib/app-count-metrics';
import { healthApp } from '#/lib/health';
import { ensureQueues, scheduleJobs, validateJobDeclarations, workDeclared } from '#/lib/jobs';
import { getBackendJobs, getBackendQueues, startDaemons } from '#/lib/module';
import { getPgBoss, stopPgBoss } from '#/lib/pg-boss';
import { baseLog } from '#/lib/pino';
import { registerPostgresMetrics } from '#/lib/postgres-metrics';
import { otel } from '#/lib/tracing';
import '#/modules.app'; // composition root: registers every backend module, whose jobs and queues this worker runs

/** How long the worker waits for the migrate companion to install the job store before giving up. */
const installWaitMs = 5 * 60 * 1000;
const installPollMs = 5_000;

/** Time until a run, as coarse as a startup line needs: 43m, 5h 43m, 2d 5h. */
function timeUntil(at: Date): string {
  const minutes = Math.max(1, Math.ceil((at.getTime() - Date.now()) / 60_000));
  const [days, hours, mins] = [Math.floor(minutes / 1440), Math.floor((minutes % 1440) / 60), minutes % 60];
  if (days) return `${days}d ${hours}h`;
  return hours ? `${hours}h ${mins}m` : `${mins}m`;
}

/** Starts the maintainer instance, waiting out a store that a companion is still installing or upgrading. */
async function startMaintainer() {
  const deadline = Date.now() + installWaitMs;
  for (;;) {
    try {
      return await getPgBoss('maintainer');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const installing = message.includes('not installed') || message.includes('requires migrations');
      if (!installing || Date.now() > deadline) throw error;
      baseLog.warn(`jobs: job store not ready (${message}), retrying in ${installPollMs / 1000}s`);
      await sleep(installPollMs);
    }
  }
}

/**
 * The jobs worker: the one process per deployment that runs pg-boss cron and supervision, the jobs modules declare,
 * and the declared queues that name a handler; a queue without one is worked elsewhere. Its own process
 * (`SERVICE=jobs`) on its configured port, or folded into the API under `singleVM`, where the API's `/health` already
 * carries the jobs component and its shutdown stops the store.
 * @returns The stop of the modules' `jobs` daemons, which the host of a folded worker calls; a no-op when jobs are off.
 */
export async function startJobsWorker(options: { port?: number; inProcess?: boolean } = {}): Promise<() => Promise<void>> {
  if (!appConfig.services.jobs.enabled) {
    baseLog.info('Jobs worker disabled by appConfig');
    return async () => {};
  }
  const port = options.port ?? appConfig.services.jobs.port;

  if (!options.inProcess) {
    otel.start();
    otel.verifyConnection();
    // The API installs the job store at boot in development; production installs it from the migrate companion.
    if (env.NODE_ENV === 'development') await waitForBackend();
  }

  const boss = await startMaintainer();
  validateJobDeclarations((cron) => boss.previewSchedule(cron, { count: 1 }));
  await ensureQueues(boss);
  await scheduleJobs(boss);
  await workDeclared(boss);
  // The one process per deployment reports the database's statistics and the app's totals, under the API's name when
  // folded into it.
  registerPostgresMetrics();
  registerAppCountMetrics();
  const stopDaemons = await startDaemons('jobs');

  const nextRuns = getBackendJobs()
    .map((job) => ({ name: job.name, at: boss.previewSchedule(job.cron, { count: 1 })[0] }))
    .sort((a, b) => a.at.getTime() - b.at.getTime())
    .map((run) => `${run.name} in ${timeUntil(run.at)}`);
  const queues = getBackendQueues().map((queue) => `${queue.name}${queue.handler ? '' : ' (worked elsewhere)'}`);
  const scheduled = nextRuns.length ? `${nextRuns.length} periodic jobs, next runs: ${nextRuns.join(', ')}` : 'no periodic jobs';
  baseLog.info(`Jobs worker: ${scheduled}${queues.length ? `; working queues: ${queues.join(', ')}` : ''}`);
  // `apply_retention()` needs the table owner: without it, no partition is created or dropped and no aged row goes.
  if (!env.DATABASE_ADMIN_URL)
    baseLog.warn('jobs: DATABASE_ADMIN_URL is not set, so the nightly retention job fails and apply_retention() never runs');

  if (!options.inProcess) {
    const server = serve({ fetch: healthApp.fetch, hostname: listenHost(), port }, () => {
      baseLog.info(`Jobs worker listening on port ${port}`);
    });
    setupGracefulShutdown({
      name: 'jobs',
      cleanup: async () => {
        server.close();
        await Promise.all([stopDaemons(), stopPgBoss()]);
        await otel.shutdown();
      },
      flush: otel.forceFlush,
      log: (msg) => baseLog.info(msg),
    });
  }
  return stopDaemons;
}
