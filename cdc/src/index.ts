// review status:unreviewed

import { type ServerType, serve } from '@hono/node-server';
import { appConfig } from 'shared';
import { createHealthApp } from 'shared/service/health-app';
import { listenHost } from 'shared/service/listen-host';
import { env } from './env';
import { log } from './lib/pino';
import { getHealthResponse } from './network/health';
import { startCdc, stopCdc } from './pipeline/start';

let healthServer: ServerType | null = null;

/** Serves CDC's health and runs CDC; resolves once CDC stops, which `stopCdcService` does. */
export async function startCdcService(): Promise<void> {
  const version = env.RELEASE_SHA;
  const healthApp = createHealthApp({
    version,
    full: () => {
      const { response, httpStatus } = getHealthResponse();
      return { httpStatus, body: { ...response, version } };
    },
  });

  // `hostname` is the Host fallback for a host-less HTTP/1.0 probe, which @hono/node-server otherwise answers 400.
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
