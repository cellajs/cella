// review:unreviewed

import process from 'node:process';
import { appConfig } from 'shared';
import { getEventLoopDelayMs } from 'shared/service/event-loop-monitor';
import { createHealthApp, type FullHealth } from 'shared/service/health-app';
import { isPool } from 'shared/telemetry/pool-metrics';
import { baseDb } from '#/db/db';
import { databaseAnswers } from '#/db/driver-client';
import { env } from '#/env';
import { cdcSocket } from '#/lib/cdc-socket';
import { appHealthComponents } from '#/lib/health.app';
import { gradeApi, gradeCdc, gradeDatabase, gradeProbe, type HealthComponent, type HealthResponse, rollupStatus } from '#/lib/health-grades';
import { probedServices, probeService } from '#/lib/health-probe';
import { gradeJobs, readJobsHealth } from '#/lib/jobs-health';
import { getBackendJobs } from '#/lib/module';
import { TTLCache } from '#/lib/ttl-cache';
import { log } from '#/utils/logger';

/** One database check per 5 s, shared by concurrent requests: a check opens a connection and the route is public. */
const databaseCache = new TTLCache<{ connected: boolean; latencyMs: number | null }>({ maxEntries: 1, defaultTtlMs: 5_000 });

/** Checks the database on a connection of its own: a frozen server counts as unreachable at the check's deadline. */
function checkDatabase(): Promise<{ connected: boolean; latencyMs: number | null }> {
  const pool = baseDb.$client;
  if (!isPool(pool)) return Promise.resolve({ connected: false, latencyMs: null });
  return databaseCache.load('database', async () => {
    const startedAt = Date.now();
    const connected = await databaseAnswers(pool.options);
    return { connected, latencyMs: connected ? Date.now() - startedAt : null };
  });
}

function gradeCdcSocket(): HealthComponent {
  const received = cdcSocket.getHealthReport();
  const report = received && { health: received.health, ageMs: Date.now() - received.receivedAt.getTime() };
  return gradeCdc(cdcSocket.getSnapshot(), report);
}

/** One jobs read per 10 s, shared by concurrent requests: a read scans the whole job table and the route is public. */
const jobsCache = new TTLCache<HealthComponent>({ maxEntries: 1, defaultTtlMs: 10_000 });

/** Forgets the cached jobs component. */
export const clearJobsHealthCache = () => jobsCache.clear();

const cachedJobsGrade = () => jobsCache.load('jobs', gradeJobStore);

const jobsUnreadable: HealthComponent = { status: 'degraded', checkedVia: 'local', reason: 'jobs_unreadable' };

async function gradeJobStore(): Promise<HealthComponent> {
  try {
    return gradeJobs(
      await readJobsHealth(),
      getBackendJobs().map(({ name }) => name),
    );
  } catch (err) {
    // The diagnostics are public, and a failed query's message can carry its SQL: the log keeps it, redacted.
    log.error('Reading the job store for health failed', { err });
    return jobsUnreadable;
  }
}

/** Grades every dependency and sibling service this service checks, one component per name, and adds the app's. */
async function getHealthResponse(): Promise<{ response: HealthResponse; httpStatus: FullHealth['httpStatus'] }> {
  const components: Record<string, HealthComponent> = {};

  const dbCheck = await checkDatabase();
  components.api = gradeApi(getEventLoopDelayMs(), process.memoryUsage());
  components.database = gradeDatabase(dbCheck.connected, dbCheck.latencyMs);
  // The job store lives in the database: a read while the database does not answer would wait out the pool.
  const readJobs = () => (dbCheck.connected ? cachedJobsGrade() : jobsUnreadable);

  if (env.SERVICE === 'jobs') {
    components.jobs = await readJobs();
  } else if (env.SERVICE === 'api') {
    if (appConfig.services.cdc.enabled) components.cdc = gradeCdcSocket();

    // Folded under singleVM, the mcp listener answers with this health app: probing it would run this aggregate again.
    const enabledServices = probedServices.filter(({ name }) => appConfig.services[name].enabled && !(name === 'mcp' && appConfig.singleVM));
    const serviceProbes = await Promise.all(
      enabledServices.map(async ({ name, url, details }) => [name, gradeProbe(await probeService(url), details)] as const),
    );
    for (const [name, component] of serviceProbes) components[name] = component;

    if (appConfig.services.jobs.enabled) components.jobs = await readJobs();
  }
  Object.assign(components, await appHealthComponents());

  const status = rollupStatus(components);
  const response: HealthResponse = { status, uptime: Math.floor(process.uptime()), components };
  const httpStatus = status === 'unhealthy' ? 503 : 200;
  return { response, httpStatus };
}

/**
 * The health routes of both listeners, answering with the release SHA the load balancer contract requires.
 * The answer is public: a component's details, an app's included, never leave the process.
 */
export const healthApp = createHealthApp({
  version: env.RELEASE_SHA,
  full: async () => {
    const { response, httpStatus } = await getHealthResponse();
    const components = Object.fromEntries(Object.entries(response.components).map(([name, { status, reason }]) => [name, { status, reason }]));
    return { httpStatus, body: { ...response, components, version: env.RELEASE_SHA } };
  },
});
