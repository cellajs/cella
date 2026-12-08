import { type ServerType, serve } from '@hono/node-server';
import { appConfig } from 'shared';
import { createHealthApp } from 'shared/service/health-app';
import { listenHost } from 'shared/service/listen-host';
import { waitForBackend } from 'shared/service/wait-for-backend';
import { setupGracefulShutdown } from 'shared/service/worker-lifecycle';
import { env } from './env';
import { log } from './lib/pino';
import { otel } from './lib/tracing';
import { getHealthResponse } from './network/health';
import { startCdcWorker, stopCdcWorker } from './pipeline/worker';

let healthServer: ServerType | null = null;

/** Resolves once CDC stops; with `inProcess` (under `singleVM`) the API's cleanup calls `shutdownCdcWorker`. */
export async function runCdcWorker(options: { inProcess?: boolean } = {}): Promise<void> {
  if (!options.inProcess) {
    if (env.NODE_ENV === 'development') await waitForBackend();
    otel.start();
    otel.verifyConnection();
  }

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

  if (!options.inProcess) {
    setupGracefulShutdown({
      name: 'cdc',
      cleanup: async () => {
        await shutdownCdcWorker();
        await otel.shutdown();
      },
      flush: otel.forceFlush,
      log: (msg) => log.info(msg),
    });
  }

  await startCdcWorker();
}

/** Closes the health server and stops CDC. */
export async function shutdownCdcWorker(): Promise<void> {
  healthServer?.close();
  await stopCdcWorker();
}
