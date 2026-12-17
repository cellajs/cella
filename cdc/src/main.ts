// review:unreviewed

import { appConfig } from 'shared';
import { runAsService } from 'shared/service/service-lifecycle';
import { waitForApi } from 'shared/service/wait-for-api';
import { env } from './env';
import { startCdcService, stopCdcService } from './index';
import { log } from './lib/pino';
import { otel } from './lib/tracing';

/** CDC in a process of its own; in development it starts once the API, which runs the migrations, answers. */
async function run() {
  if (!appConfig.services.cdc.enabled) return log.info('CDC disabled by appConfig');
  await runAsService({
    name: 'cdc',
    log: (msg) => log.info(msg),
    otel,
    start: async () => {
      if (env.NODE_ENV === 'development') await waitForApi();
      await startCdcService();
    },
    stop: stopCdcService,
  });
}

await run();
