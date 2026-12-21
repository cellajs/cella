// review:unreviewed

import { appConfig } from 'shared';
import { runAsService } from 'shared/service/service-lifecycle';
import { waitForApi } from 'shared/service/wait-for-api';
import { startCdcService, stopCdcService } from './index';
import { log } from './lib/pino';
import { otel } from './lib/tracing';

/** Runs CDC as a standalone service; waits for the API to start and run migrations in dev stack. */
async function run() {
  if (!appConfig.services.cdc.enabled) return log.info('CDC disabled by appConfig');
  await runAsService({
    name: 'cdc',
    log: (msg) => log.info(msg),
    otel,
    start: async () => {
      if (appConfig.isDevStack) await waitForApi();
      await startCdcService();
    },
    stop: stopCdcService,
  });
}

await run();
