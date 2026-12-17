// review:unreviewed

import process from 'node:process';
import { appConfig, recordFromKeys } from 'shared';
import { listenHost } from 'shared/service/listen-host';
import { runAsService } from 'shared/service/service-lifecycle';
import { waitForApi } from 'shared/service/wait-for-api';
import { env } from '#/env';
import { type AppBackendServiceName, appBackendServiceNames, type ProcessService } from '#/env-service-secrets';
import type { BackendService } from '#/lib/module';

type StandaloneService = Exclude<ProcessService, 'api' | 'migrate'>;

/**
 * Runs a service in a process of its own; a disabled one starts nothing, its telemetry included.
 * In development the service starts once the API answers: the API runs the migrations at boot.
 */
async function runStandalone(name: StandaloneService, load: () => Promise<Pick<BackendService, 'start' | 'stop'>>) {
  if (!appConfig.services[name].enabled) return console.info(`[${name}] disabled by appConfig`);
  // Before the service's code: tracing patches only a `pg` loaded after it.
  const { otel } = await import('#/lib/tracing');
  const { baseLog } = await import('#/lib/pino');
  const { start, stop } = await load();
  await runAsService({
    name,
    otel,
    log: (msg) => baseLog.info(msg),
    start: async () => {
      if (env.NODE_ENV === 'development') await waitForApi();
      await start();
    },
    stop,
  });
}

async function appService(name: AppBackendServiceName) {
  await import('#/modules.app');
  const service = (await import('#/lib/module')).getBackendServices().find((candidate) => candidate.name === name);
  if (!service) throw new Error(`No backend module declares the service ${name}: give its module a \`service\` of that name.`);
  return service;
}

/** The jobs service with its own health listener; folded into the API, the API's `/health` carries the jobs component. */
async function jobsService(): Promise<Pick<BackendService, 'start' | 'stop'>> {
  const [{ serve }, { healthApp }, { stopPgBoss }, { baseLog }, { startJobsService, stopJobsService }] = await Promise.all([
    import('@hono/node-server'),
    import('#/lib/health'),
    import('#/lib/pg-boss'),
    import('#/lib/pino'),
    import('#/lib/jobs-service'),
  ]);
  const { port } = appConfig.services.jobs;
  let server: ReturnType<typeof serve> | undefined;
  return {
    start: async () => {
      await startJobsService();
      server = serve({ fetch: healthApp.fetch, hostname: listenHost(), port }, () => baseLog.info(`Jobs service listening on port ${port}`));
    },
    stop: async () => {
      server?.close();
      await Promise.all([stopJobsService(), stopPgBoss()]);
    },
  };
}

// MCP, OAuth and jobs skip API initialization and wait for the migrate companion's migrations.
const entries: Record<ProcessService, () => Promise<unknown>> = {
  ...recordFromKeys(appBackendServiceNames, (name) => () => runStandalone(name, () => appService(name))),
  api: () => import('#/main.api'),
  migrate: () => import('#/main.migrate'),
  mcp: () =>
    runStandalone('mcp', async () => {
      const { startMcpService, stopMcpService } = await import('#/modules/mcp/mcp-service');
      return { start: startMcpService, stop: stopMcpService };
    }),
  oauth: () =>
    runStandalone('oauth', async () => {
      // `startOauthService` imports the other two after the wait for the API: loaded here, they load during it.
      const [{ startOauthService, stopOauthService }] = await Promise.all([
        import('#/modules/oauth-server/oauth-service'),
        import('#/modules/oauth-server/provider'),
        import('#/modules/oauth-server/server'),
      ]);
      return { start: startOauthService, stop: stopOauthService };
    }),
  jobs: () => runStandalone('jobs', jobsService),
};

await entries[env.SERVICE]().catch((error: unknown) => {
  // Exit only once the line had time to flush.
  process.stderr.write(`[${env.SERVICE}] Failed to start: ${error instanceof Error ? error.stack : error}\n`);
  setTimeout(() => process.exit(1), 500);
});
