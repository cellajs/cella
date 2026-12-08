import { appConfig } from 'shared';
import { createLog, createLogger } from 'shared/telemetry/pino';
import { env } from '#/env';
import { otlpSink, serviceName } from '#/lib/otel-env';
import { redactPaths } from '#/lib/redact-keys';

// NODE_ENV=production in containers disables pino-pretty.
const isProduction = appConfig.mode === 'production' || env.NODE_ENV === 'production';
const isTest = appConfig.mode === 'test';

/** Censored in every backend log line: secret columns and transport keys, plus the auth headers of a logged request. */
export const backendRedactPaths = [...redactPaths, 'req.headers.authorization', 'req.headers.cookie', 'req.headers["x-embedded-session"]'];

const loggerOptions = {
  level: env.PINO_LOG_LEVEL,
  isProduction,
  isTest,
  sink: otlpSink,
  serviceName,
  serviceVersion: env.RELEASE_SHA,
  redactPaths: backendRedactPaths,
};

/** Request logger: pino-pretty in dev, JSON to stdout in production, the OTLP sink when one is set. */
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
export const baseLog = createLog(createLogger(loggerOptions));
