// review:unreviewed

import { type ServerType, serve } from '@hono/node-server';
import { appConfig } from 'shared';
import { createHealthEndpoint } from 'shared/service/health-endpoint';
import { listenHost } from 'shared/service/listen-host';
import { closeServer } from 'shared/service/service-lifecycle';
import { env } from './env';
import { log } from './lib/pino';
import { healthComponents } from './network/health';
import { startCdc, stopCdc } from './pipeline/start';

/** CDC's logger: a process that hosts CDC logs its crash under CDC's name. */
export { log } from './lib/pino';
/** CDC's telemetry: a process that hosts CDC shuts it down after `stopCdcService`. */
export { otel } from './lib/tracing';

let healthServer: ServerType | undefined;

/** Starts the CDC health server and replication loop; resolves once `stopCdcService` stops CDC. */
export async function startCdcService(): Promise<void> {
  const healthEndpoint = createHealthEndpoint({ version: env.RELEASE_SHA, components: healthComponents });

  // `hostname` acts as Host fallback for host-less HTTP/1.0 probes (otherwise @hono/node-server returns 400).
  const { port } = appConfig.services.cdc;
  healthServer = serve({ fetch: healthEndpoint.fetch, hostname: listenHost(), port }, () => {
    log.info(`CDC health server listening on port ${port}`);
  });

  await startCdc();
}

/** Closes the health server and stops CDC. */
export async function stopCdcService(): Promise<void> {
  await Promise.all([closeServer(healthServer), stopCdc()]);
}
