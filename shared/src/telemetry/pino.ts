// review:unreviewed

import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { trace } from '@opentelemetry/api';
import pino from 'pino';
import type { z } from 'zod';
import type { Severity } from '../../types.ts';
import { appConfig } from '../config-builder/app-config.ts';
import type { serviceEnvBase } from '../service/service-env.ts';
import { isRecord } from '../utils/as-record.ts';
import { parseJson } from '../utils/parse-json.ts';
import { failedQueryReason, isFailedQueryMessage, replaceInStack } from './failed-query.ts';
import type { OtelLogTransportOptions } from './otel-log-transport.ts';
import { redactValues } from './redact.ts';
import type { ServiceTelemetry } from './service-name.ts';

interface CreateLoggerOptions {
  /** Absent, tests log nothing and other modes log at `info`. */
  level?: Severity | 'silent';
  /** Keys whose value is redacted at any depth of every line (secret columns, transport keys); required for every logger. */
  secretKeys: ReadonlySet<string>;
  /** pino-pretty options over the console defaults; unused where the console writes JSON. */
  transportOptions?: Record<string, unknown>;
  /** Identifies the service for exported logs; outside tests they ship to its sink beside the console. */
  service?: ServiceTelemetry;
  /** Writes every line here and builds no console or OTel target (tests). */
  destination?: pino.DestinationStream;
}

/** Database error fields that quote row or statement data (e.g. unique violation `detail`). */
const valueQuotingFields = ['detail', 'where', 'internalQuery'] as const;

/** Rewrites, in place, the error nodes the serializer built: a failed query states the database's reason, and no node keeps a field that quotes row data. */
const withoutRowData = (error: unknown): void => {
  if (!isRecord(error)) return;
  const { message, stack } = error;
  if (typeof message !== 'string') return;

  if (isFailedQueryMessage(message)) {
    const reason = failedQueryReason(error.cause);
    error.message = reason;
    if (typeof stack === 'string') error.stack = replaceInStack(stack, message, reason);
    delete error.query;
    delete error.params;
  }
  for (const field of valueQuotingFields) delete error[field];

  withoutRowData(error.cause);
  if (Array.isArray(error.aggregateErrors)) error.aggregateErrors.forEach(withoutRowData);
};

/** Pino's `errWithCause` output, without row data. */
const serializeError = (err: unknown): unknown => {
  const serialized: unknown = pino.stdSerializers.errWithCause(err as Error);
  // Include `name` beside class (`type`) for consistent OTLP exception typing.
  if (err instanceof Error && serialized && typeof serialized === 'object' && !('name' in serialized)) Object.assign(serialized, { name: err.name });
  withoutRowData(serialized);
  return serialized;
};

/**
 * A line as pino wrote it, with every string redacted and every secret key's value replaced.
 * @throws When the line is no JSON object: an unredacted line must not reach a destination.
 */
const redactLine = (line: string, secretKeys: ReadonlySet<string>): string => {
  const parsed = parseJson(line);
  if (!isRecord(parsed)) throw new Error('A log line is no JSON object');
  return `${JSON.stringify(redactValues(parsed, secretKeys))}\n`;
};

/** Path to the OTLP log transport (beside this file in source, or its own entry in service builds). */
const otelLogTransportPath = fileURLToPath(new URL(`./otel-log-transport.${import.meta.url.endsWith('.ts') ? 'ts' : 'js'}`, import.meta.url));

const resolvable = (name: string) => {
  try {
    createRequire(import.meta.url).resolve(name);
    return true;
  } catch {
    return false;
  }
};

/** A service's pino logger: every line it writes is redacted, whatever built it. */
export const createLogger = ({
  level,
  secretKeys,
  transportOptions,
  service,
  destination: injectedDestination,
}: CreateLoggerOptions): pino.Logger => {
  const isTest = appConfig.mode === 'test';
  // pino-pretty is a devDependency: an image started in a local mode logs JSON too.
  const jsonConsole = appConfig.isDeployed || !resolvable('pino-pretty');
  const consoleTarget: pino.TransportTargetOptions = jsonConsole
    ? { target: 'pino/file', options: { destination: 1 } }
    : {
        target: 'pino-pretty',
        options: { colorize: true, singleLine: true, ignore: 'pid,hostname', ...transportOptions },
      };

  // The transport runs in a worker thread and builds its own exporter from the sink's options.
  const otelTarget: pino.TransportTargetOptions | undefined =
    !injectedDestination && !isTest && service?.sink
      ? {
          target: otelLogTransportPath,
          options: {
            resourceAttributes: {
              'service.name': service.name,
              ...(service.version && { 'service.version': service.version }),
              'deployment.environment.name': appConfig.mode,
            },
            exporterOptions: service.sink('logs'),
            // A development restart skips the flush, as ./otel.ts does for the other signals.
            flushOnClose: appConfig.mode !== 'development',
          } satisfies OtelLogTransportOptions,
        }
      : undefined;

  // Without OTel: raw stdout for JSON (no worker thread), else the pretty transport.
  const destination =
    injectedDestination ??
    (otelTarget ? pino.transport({ targets: [consoleTarget, otelTarget] }) : jsonConsole ? undefined : pino.transport(consoleTarget));

  return pino(
    {
      level: level ?? (isTest ? 'silent' : 'info'),
      // An Error under `err` or `error` keeps its `cause` chain, where Drizzle puts the pg error.
      serializers: { err: serializeError, error: serializeError },
      // The one hook that receives a whole line: its message, its bindings and what the serializers and the mixin built.
      hooks: { streamWrite: (line) => redactLine(line, secretKeys) },
      // The OTel transport links a record to its span only when it finds all three keys.
      mixin() {
        const spanContext = trace.getActiveSpan()?.spanContext();
        return spanContext?.traceId ? { trace_id: spanContext.traceId, span_id: spanContext.spanId, trace_flags: spanContext.traceFlags } : {};
      },
      // With OTel, `level` stays numeric for the transport to map to a severity.
      formatters: otelTarget ? {} : { level: (label) => ({ level: label.toUpperCase() }) },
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

export type LogMeta = {
  err?: unknown;
  /** Set where the line's span records its exception, which a monitor counts from the span alone. */
  spanHoldsException?: true;
} & Record<string, unknown>;

export type LogFn = (msg: string, meta?: LogMeta) => void;
export type Log = Record<Severity, LogFn>;

/** Level methods over a pino logger; an `err` in the meta may be any throwable. */
export const createLog = (logger: pino.Logger): Log => {
  const recent = new Map<string, { lastEmitAt: number; suppressed: number }>();

  // Warn and above only: level filtering already handles heartbeats and progress messages.
  // A line whose span holds its exception repeats under its own key: a monitor counts `repeated` of the other lines alone.
  const shouldEmit = (severity: Severity, msg: string, onSpan: boolean): { emit: boolean; repeated?: number } => {
    if (severity !== 'warn' && severity !== 'error' && severity !== 'fatal') return { emit: true };
    const key = `${severity}:${onSpan ? 'span:' : ''}${msg}`;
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
      const { emit, repeated } = shouldEmit(severity, msg, meta?.spanHoldsException === true);
      if (!emit) return;
      const { err, ...rest } = meta ?? {};
      logger[severity]({
        ...rest,
        ...(err !== undefined && { err: toError(err) }),
        ...(repeated && { repeated }),
        msg,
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

type ServiceLogEnv = Pick<z.infer<typeof serviceEnvBase>, 'PINO_LOG_LEVEL'>;

/** A service's `Log`; pass the backend's `secretLogKeys` export so that the service redacts the keys the API does. */
export const createServiceLog = (service: ServiceTelemetry, env: ServiceLogEnv, secretKeys: ReadonlySet<string>): Log =>
  createLog(createLogger({ level: env.PINO_LOG_LEVEL, service, secretKeys }));
