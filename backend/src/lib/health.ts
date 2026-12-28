// review:unreviewed

import { appConfig } from 'shared';
import { getEventLoopDelayMs } from 'shared/service/event-loop-monitor';
import { createHealthEndpoint } from 'shared/service/health-endpoint';
import { isPool } from 'shared/telemetry/pool-metrics';
import { baseDb } from '#/db/db';
import { databaseResponds } from '#/db/driver-client';
import { env } from '#/env';
import { cdcSocket } from '#/lib/cdc-socket';
import { appHealthComponents } from '#/lib/health.app';
import { gradeCdc, gradeDatabase, gradeEventLoop, type HealthComponent } from '#/lib/health-grades';
import { probedServices, probeService } from '#/lib/health-probe';
import { findJobsHealth, gradeJobs } from '#/lib/jobs-health';
import { getBackendJobs } from '#/lib/module';
import { TTLCache } from '#/lib/ttl-cache';
import { log } from '#/utils/logger';

/** One database check per 5 s, shared by concurrent requests: a check opens a connection and the route is public. */
const databaseCache = new TTLCache<boolean>({ maxEntries: 1, defaultTtlMs: 5_000 });

/** Checks the database on a connection of its own: a frozen server counts as unreachable at the check's deadline. */
function checkDatabase(): Promise<boolean> {
  const pool = baseDb.$client;
  if (!isPool(pool)) return Promise.resolve(false);
  return databaseCache.load('database', () => databaseResponds(pool.options));
}

function gradeCdcSocket(): HealthComponent {
  const received = cdcSocket.getHealthReport();
  const report = received && { health: received.health, ageMs: Date.now() - received.receivedAt.getTime() };
  return gradeCdc(cdcSocket.isConnected(), report);
}

/** One jobs read per 10 s, shared by concurrent requests: a read scans the whole job table and the route is public. */
const jobsCache = new TTLCache<HealthComponent>({ maxEntries: 1, defaultTtlMs: 10_000 });

/** Forgets the cached jobs component. */
export const clearJobsHealthCache = () => jobsCache.clear();

const cachedJobsGrade = () => jobsCache.load('jobs', gradeJobStore);

const jobsUnreadable: HealthComponent = { status: 'degraded', reason: 'jobs_unreadable' };

async function gradeJobStore(): Promise<HealthComponent> {
  try {
    return gradeJobs(
      await findJobsHealth(),
      getBackendJobs().map(({ name }) => name),
    );
  } catch (err) {
    // The diagnostics are public, and a failed query's message is its SQL: the log line states the database's reason.
    log.error('Reading the job store for health failed', { err });
    return jobsUnreadable;
  }
}

/** Grades every dependency and sibling service this service checks, one component per name, and adds the app's. */
async function getHealthComponents(): Promise<Record<string, HealthComponent>> {
  const components: Record<string, HealthComponent> = {};

  const databaseConnected = await checkDatabase();
  components.api = { status: gradeEventLoop(getEventLoopDelayMs()) };
  components.database = gradeDatabase(databaseConnected);
  // The job store lives in Postgres: querying while the database is unresponsive would stall on the pool.
  const readJobs = () => (databaseConnected ? cachedJobsGrade() : jobsUnreadable);

  if (env.SERVICE === 'jobs') {
    components.jobs = await readJobs();
  } else if (env.SERVICE === 'api') {
    if (appConfig.services.cdc.enabled) components.cdc = gradeCdcSocket();

    // Under singleVM, the mcp listener serves this same health app: probing it would recurse.
    const enabledServices = probedServices.filter(({ name }) => appConfig.services[name].enabled && !(name === 'mcp' && appConfig.singleVM));
    const serviceProbes = await Promise.all(enabledServices.map(async ({ name, url }) => [name, await probeService(url)] as const));
    for (const [name, component] of serviceProbes) components[name] = component;

    if (appConfig.services.jobs.enabled) components.jobs = await readJobs();
  }
  Object.assign(components, await appHealthComponents());
  return components;
}

/** Health routes for both listeners, returning the release SHA required by the load balancer contract. */
export const healthEndpoint = createHealthEndpoint({ version: env.RELEASE_SHA, components: getHealthComponents });
