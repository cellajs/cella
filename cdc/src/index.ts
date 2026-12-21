// review:unreviewed

import { type ServerType, serve } from '@hono/node-server';
import { appConfig } from 'shared';
import { createHealthApp } from 'shared/service/health-app';
import { listenHost } from 'shared/service/listen-host';
import { env } from './env';
import { log } from './lib/pino';
import { healthComponents } from './network/health';
import { startCdc, stopCdc } from './pipeline/start';

let healthServer: ServerType | null = null;

/** Starts the CDC health server and replication loop; resolves once `stopCdcService` stops CDC. */
export async function startCdcService(): Promise<void> {
  const healthApp = createHealthApp({ version: env.RELEASE_SHA, components: healthComponents });

  // `hostname` acts as Host fallback for host-less HTTP/1.0 probes (otherwise @hono/node-server returns 400).
  const { port } = appConfig.services.cdc;
  healthServer = serve({ fetch: healthApp.fetch, hostname: listenHost(), port }, () => {
    log.info(`CDC health server listening on port ${port}`);
  });

  await startCdc();
}

/** Closes the health server and stops CDC. */
export async function stopCdcService(): Promise<void> {
  healthServer?.close();
  await stopCdc();
}
