// review status:unreviewed

import process from 'node:process';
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

void run().catch((error) => {
  // Write directly to stderr: the crash may be the logger's own init failing.
  const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.stderr.write(`[cdc] failed to start: ${message}\n`);
  process.exitCode = 1;
});
