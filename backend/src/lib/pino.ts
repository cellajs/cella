// review:unreviewed

import { createLog, createLogger } from 'shared/telemetry/pino';
import { env } from '#/env';
import { service } from '#/lib/otel-env';
import { redactPaths } from '#/lib/redact-keys';

/** Censored in every backend log line: secret columns and transport keys, plus the auth headers of a logged request. */
export const backendRedactPaths = [...redactPaths, 'req.headers.authorization', 'req.headers.cookie', 'req.headers["x-embedded-session"]'];

const loggerOptions = { level: env.PINO_LOG_LEVEL, service, redactPaths: backendRedactPaths };

/** Request logger: one line per request locally, JSON to stdout when deployed, the OTLP sink when one is set. */
export const requestLogger = createLogger({
  ...loggerOptions,
  pretty: {
    message: ({ method, status, url, responseTime, userId }) => `${method} ${status} ${url} (${responseTime}ms)${userId ? ` @${userId}` : ''}`,
  },
});

/** Context-free log facade; request and job code uses `log` from `#/utils/logger`, which adds the ambient ids. */
export const baseLog = createLog(createLogger(loggerOptions));
