import process from 'node:process';
import { type AppServiceConfig, appConfig, recordFromKeys } from 'shared';
import { env } from '#/env';
import { type AppWorkerService, appWorkerServices, type ProcessService } from '#/env-service-secrets';

/** Starts the app's worker `name` in a process of its own, from the backend module whose `worker` it is. */
async function startAppWorker(name: AppWorkerService) {
  // Before the modules: tracing patches only a `pg` loaded after it.
  await import('#/lib/tracing');
  await import('#/modules.app');
  const worker = (await import('#/lib/module')).getBackendWorkers().find((candidate) => candidate.name === name);
  if (!worker) throw new Error(`No backend module declares the worker ${name}: give its module a \`worker\` of that name.`);
  const { enabled, port }: AppServiceConfig = appConfig.services[name];
  if (!enabled) return console.info(`[${name}] disabled by appConfig`);
  await worker.start({ port, inProcess: false });
}

// One entry per service. MCP, OAuth and jobs skip API initialization and wait for the migrate companion's migrations.
const entries: Record<ProcessService, () => Promise<unknown>> = {
  ...recordFromKeys(appWorkerServices, (name) => () => startAppWorker(name)),
  api: () => import('#/main.api'),
  migrate: () => import('#/main.migrate'),
  mcp: () => import('#/modules/mcp/worker/mcp-worker-entry').then((m) => m.startMcpWorker()),
  oauth: () => import('#/modules/oauth-server/worker/oauth-worker-entry').then((m) => m.startOauthWorker()),
  jobs: () => import('#/lib/jobs-worker').then((m) => m.startJobsWorker()),
};

await entries[env.SERVICE]().catch((error: unknown) => {
  // Exit only once the line had time to flush.
  process.stderr.write(`[${env.SERVICE}] Failed to start: ${error instanceof Error ? error.stack : error}\n`);
  setTimeout(() => process.exit(1), 500);
});
