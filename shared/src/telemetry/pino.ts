import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { trace } from '@opentelemetry/api';
import pino from 'pino';
import type { z } from 'zod';
import type { Severity } from '../../types.ts';
import { appConfig } from '../config-builder/app-config.ts';
import type { serviceEnvBase } from '../service/service-env.ts';
import { failedQueryReason, isFailedQueryMessage, replaceInStack } from './failed-query.ts';
import type { OtelLogTransportOptions } from './otel-log-transport.ts';
import { type OtlpSink, type OtlpSinkEnv, resolveOtlpSink } from './otlp-sink.ts';
import { redactText, redactUrl } from './redact-url.ts';

interface CreateLoggerOptions {
  /** Absent, tests log nothing and other modes log at `info`. */
  level?: Severity | 'silent';
  isProduction: boolean;
  isTest: boolean;
  /** fast-redact paths censored in every line (secret columns, transport keys); required for every logger. */
  redactPaths: readonly string[];
  /** Merged over the level formatter. */
  formatters?: pino.LoggerOptions['formatters'];
  /** pino-pretty options over the console defaults; unused where the console writes JSON. */
  transportOptions?: Record<string, unknown>;
  /** Where logs ship beside the console outside tests; absent, the console is the only target. */
  sink?: OtlpSink;
  /** Reported as `service.name` on exported logs; match the service's tracing serviceName. */
  serviceName?: string;
  /** Release identifier reported as `service.version` on exported logs. */
  serviceVersion?: string;
  /** Writes every line here and builds no console or OTel target (tests). */
  destination?: pino.DestinationStream;
}

/** Depth of nested causes that get redacted; deeper causes stay as the serializer wrote them. */
const maxCauseDepth = 8;

/** The fields of a database error that quote the row or statement: a unique violation's `detail` names the value. */
const valueQuotingFields = ['detail', 'where', 'internalQuery'] as const;

/** Removes failed queries and URL secrets, in place, from the error nodes the serializer built and their causes. */
const redactSerializedError = (node: unknown, depth = 0): void => {
  if (typeof node !== 'object' || node === null || depth > maxCauseDepth) return;
  const error = node as Record<string, unknown>;
  const { message, stack } = error;
  if (typeof message !== 'string') return;

  if (isFailedQueryMessage(message)) {
    const reason = failedQueryReason(error.cause);
    error.message = redactUrl(reason);
    if (typeof stack === 'string') error.stack = replaceInStack(stack, message, reason);
    delete error.query;
    delete error.params;
  } else {
    error.message = redactText(message);
  }
  if (typeof error.stack === 'string') error.stack = redactText(error.stack);
  for (const field of valueQuotingFields) delete error[field];

  redactSerializedError(error.cause, depth + 1);
  if (Array.isArray(error.aggregateErrors)) {
    for (const inner of error.aggregateErrors) redactSerializedError(inner, depth + 1);
  }
};

/** Pino's `errWithCause` output without failed-query values or URL secrets. */
const serializeError = (err: unknown): unknown => {
  const serialized: unknown = pino.stdSerializers.errWithCause(err as Error);
  // The error's `name` beside its class (`type`): the OTLP log transport names the exception the way a span does.
  if (err instanceof Error && serialized && typeof serialized === 'object' && !('name' in serialized)) Object.assign(serialized, { name: err.name });
  redactSerializedError(serialized);
  return serialized;
};

/** The OTLP log transport: next to this module in source, and its own entry next to the bundle in a service build. */
const otelLogTransportPath = fileURLToPath(new URL(`./otel-log-transport.${import.meta.url.endsWith('.ts') ? 'ts' : 'js'}`, import.meta.url));

const resolvable = (name: string) => {
  try {
    createRequire(import.meta.url).resolve(name);
    return true;
  } catch {
    return false;
  }
};

/** A service's pino logger: errors and URLs are scrubbed and `redactPaths` censored. */
export const createLogger = ({
  level,
  isProduction,
  isTest,
  redactPaths,
  formatters,
  transportOptions,
  sink,
  serviceName,
  serviceVersion,
  destination: injectedDestination,
}: CreateLoggerOptions): pino.Logger => {
  // pino-pretty is a devDependency: an image started outside production mode logs JSON too.
  const consoleTarget: pino.TransportTargetOptions =
    isProduction || !resolvable('pino-pretty')
      ? { target: 'pino/file', options: { destination: 1 } }
      : {
          target: 'pino-pretty',
          options: { colorize: true, singleLine: true, ignore: 'pid,hostname', ...transportOptions },
        };

  // The transport runs in a worker thread and builds its own exporter from the sink's options.
  const otelTarget: pino.TransportTargetOptions | undefined =
    !injectedDestination && !isTest && sink
      ? {
          target: otelLogTransportPath,
          options: {
            resourceAttributes: {
              ...(serviceName && { 'service.name': serviceName }),
              ...(serviceVersion && { 'service.version': serviceVersion }),
              'deployment.environment.name': appConfig.mode,
            },
            exporterOptions: sink('logs'),
          } satisfies OtelLogTransportOptions,
        }
      : undefined;

  // Without OTel: raw stdout in production (no worker thread), pretty transport in dev.
  const destination =
    injectedDestination ??
    (otelTarget ? pino.transport({ targets: [consoleTarget, otelTarget] }) : isProduction ? undefined : pino.transport(consoleTarget));

  return pino(
    {
      level: level ?? (isTest ? 'silent' : 'info'),
      // An Error under `err` or `error` keeps its `cause` chain, where Drizzle puts the pg error.
      serializers: {
        err: serializeError,
        error: serializeError,
        url: (url: unknown) => (typeof url === 'string' ? redactUrl(url) : url),
      },
      // The OTel transport links a record to its span only when it finds all three keys.
      mixin() {
        const spanContext = trace.getActiveSpan()?.spanContext();
        return spanContext?.traceId ? { trace_id: spanContext.traceId, span_id: spanContext.spanId, trace_flags: spanContext.traceFlags } : {};
      },
      formatters: {
        // With OTel, `level` stays numeric for the transport to map to a severity.
        ...(!otelTarget && { level: (label) => ({ level: label.toUpperCase() }) }),
        ...formatters,
      },
      redact: { paths: [...redactPaths], censor: '[REDACTED]' },
    },
    destination,
  );
};

// A warn, error or fatal line repeated within this window is dropped; the first after the window carries `repeated: N`.
const dedupWindowMs = 30_000;
const dedupMaxKeys = 500;

/** Wrap non-Error throwables so the `err` serializer always yields { type, message, stack }. */
const toError = (err: unknown): Error => {
  if (err instanceof Error) return err;
  try {
    return new Error(typeof err === 'string' ? err : JSON.stringify(err));
  } catch {
    return new Error(String(err));
  }
};

export type LogMeta = { err?: unknown } & Record<string, unknown>;

export type LogFn = (msg: string, meta?: LogMeta) => void;
export type Log = Record<Severity, LogFn>;

/** Level methods over a pino logger; an `err` in the meta may be any throwable. */
export const createLog = (logger: pino.Logger): Log => {
  const recent = new Map<string, { lastEmitAt: number; suppressed: number }>();

  // Warn and above only: level filtering already handles heartbeats and progress messages.
  const shouldEmit = (severity: Severity, msg: string): { emit: boolean; repeated?: number } => {
    if (severity !== 'warn' && severity !== 'error' && severity !== 'fatal') return { emit: true };
    const key = `${severity}:${msg}`;
    const now = Date.now();
    const entry = recent.get(key);
    if (entry && now - entry.lastEmitAt < dedupWindowMs) {
      entry.suppressed += 1;
      return { emit: false };
    }
    if (recent.size >= dedupMaxKeys) {
      for (const [staleKey, stale] of recent) {
        if (now - stale.lastEmitAt >= dedupWindowMs) recent.delete(staleKey);
      }
    }
    recent.set(key, { lastEmitAt: now, suppressed: 0 });
    return { emit: true, repeated: entry?.suppressed || undefined };
  };

  const emitAt =
    (severity: Severity): LogFn =>
    (msg, meta) => {
      const { emit, repeated } = shouldEmit(severity, msg);
      if (!emit) return;
      const { err, ...rest } = meta ?? {};
      logger[severity]({
        ...rest,
        ...(err !== undefined && { err: toError(err) }),
        ...(repeated && { repeated }),
        // A message can quote a URL.
        msg: redactUrl(msg),
      });
    };

  return {
    trace: emitAt('trace'),
    debug: emitAt('debug'),
    info: emitAt('info'),
    warn: emitAt('warn'),
    error: emitAt('error'),
    fatal: emitAt('fatal'),
  };
};

type ServiceLogEnv = Pick<z.infer<typeof serviceEnvBase>, 'NODE_ENV' | 'PINO_LOG_LEVEL' | 'RELEASE_SHA'> & OtlpSinkEnv;

/** A service's `Log`; pass the backend's `redactPaths` export so that the service censors the keys the API does. */
export const createServiceLog = (serviceSuffix: string, env: ServiceLogEnv, redactPaths: readonly string[]): Log =>
  createLog(
    createLogger({
      level: env.PINO_LOG_LEVEL,
      isProduction: env.NODE_ENV === 'production',
      isTest: env.NODE_ENV === 'test',
      sink: resolveOtlpSink(env),
      serviceName: `${appConfig.slug}-${serviceSuffix}`,
      serviceVersion: env.RELEASE_SHA,
      redactPaths,
    }),
  );
