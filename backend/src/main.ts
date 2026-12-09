import process from 'node:process';
import { type AppServiceConfig, appConfig, recordFromKeys } from 'shared';
import { env } from '#/env';
import { type AppBackendServiceName, appBackendServiceNames, type ProcessService } from '#/env-service-secrets';

async function startAppBackendService(name: AppBackendServiceName) {
  // Before the modules: tracing patches only a `pg` loaded after it.
  await import('#/lib/tracing');
  await import('#/modules.app');
  const service = (await import('#/lib/module')).getBackendServices().find((candidate) => candidate.name === name);
  if (!service) throw new Error(`No backend module declares the service ${name}: give its module a \`service\` of that name.`);
  const { enabled, port }: AppServiceConfig = appConfig.services[name];
  if (!enabled) return console.info(`[${name}] disabled by appConfig`);
  await service.start({ port, inProcess: false });
}

// MCP, OAuth and jobs skip API initialization and wait for the migrate companion's migrations.
const entries: Record<ProcessService, () => Promise<unknown>> = {
  ...recordFromKeys(appBackendServiceNames, (name) => () => startAppBackendService(name)),
  api: () => import('#/main.api'),
  migrate: () => import('#/main.migrate'),
  mcp: () => import('#/modules/mcp/mcp-service').then((m) => m.startMcpService()),
  oauth: () => import('#/modules/oauth-server/oauth-service').then((m) => m.startOauthService()),
  jobs: () => import('#/lib/jobs-service').then((m) => m.startJobsService()),
};

await entries[env.SERVICE]().catch((error: unknown) => {
  // Exit only once the line had time to flush.
  process.stderr.write(`[${env.SERVICE}] Failed to start: ${error instanceof Error ? error.stack : error}\n`);
  setTimeout(() => process.exit(1), 500);
});
