// review:flipvanhaaren status:reviewed (2026-12-12, 9eea7d7a)

import process from 'node:process';
import { appConfig } from 'shared';
import { runAsService } from 'shared/service/service-lifecycle';
import { startYjsRelay, stopYjsRelay } from './index';
import { log } from './lib/pino';
import { otel } from './lib/tracing';

/** The relay in a process of its own. */
async function run() {
  if (!appConfig.services.yjs.enabled) return log.info('Yjs relay disabled by appConfig');
  await runAsService({ name: 'yjs', log: (msg) => log.info(msg), otel, start: startYjsRelay, stop: stopYjsRelay });
}

void run().catch((error) => {
  const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.stderr.write(`[yjs] failed to start: ${message}\n`);
  process.exitCode = 1;
});
