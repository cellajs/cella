// review:unreviewed

import { createLog, createLogger } from 'shared/telemetry/pino';
import { env } from '#/env';
import { secretLogKeys } from '#/lib/redact-keys';
import { serviceTelemetry } from '#/lib/service-telemetry';

const loggerOptions = { level: env.PINO_LOG_LEVEL, secretKeys: secretLogKeys };

/** Request logger, to the console alone: pino-pretty locally, JSON when deployed. A monitor reads a request from its server span. */
export const requestLogger = createLogger({
  ...loggerOptions,
  transportOptions: {
    colorize: false,
    singleLine: false,
    ignore: 'pid,hostname,level',
    messageFormat: '{method} {status} {url} ({responseTime}ms){if userId} @{userId}{end}',
    hideObject: true,
  },
});

/** Context-free log facade; request and job code uses `log` from `#/utils/logger`, which adds the ambient ids. */
export const baseLog = createLog(createLogger({ ...loggerOptions, service: serviceTelemetry }));
