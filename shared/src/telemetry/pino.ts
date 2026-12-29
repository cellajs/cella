// review:unreviewed

import { createRequire } from 'node:module';
import { trace } from '@opentelemetry/api';
import pino from 'pino';
import type { z } from 'zod';
import type { Severity } from '../../types.ts';
import { appConfig } from '../config-builder/app-config.ts';
import type { serviceEnvBase } from '../service/service-env.ts';
import { isRecord } from '../utils/as-record.ts';
import { parseJson } from '../utils/parse-json.ts';
import { failedQueryReason, isFailedQueryMessage, replaceInStack } from './failed-query.ts';
import { lineLoggerByService, toLogRecord } from './log-record.ts';
import { redactValues } from './redact.ts';
import type { ServiceTelemetry } from './service-name.ts';

interface CreateLoggerOptions {
  /** Absent, tests log nothing and other modes log at `info`. */
  level?: Severity | 'silent';
  /** Keys whose value is redacted at any depth of every line (secret columns, transport keys); required for every logger. */
  secretKeys: ReadonlySet<string>;
  /** pino-pretty options over the console defaults; unused where the console writes JSON. */
  transportOptions?: Record<string, unknown>;
  /** Its SDK exports every line beside the console; absent, lines go to the console alone. */
  service?: ServiceTelemetry;
  /** Writes every line here and builds no console target (tests). */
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
 * The fields of a line as pino wrote it, with every string redacted and every secret key's value replaced.
 * @throws When the line is no JSON object: an unredacted line must not reach a destination.
 */
const redactedFields = (line: string, secretKeys: ReadonlySet<string>): Record<string, unknown> => {
  const parsed = parseJson(line);
  if (!isRecord(parsed)) throw new Error('A log line is no JSON object');
  return redactValues(parsed, secretKeys);
};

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
  // Without a destination pino writes JSON to stdout itself, and no worker thread holds up an exit.
  const destination =
    injectedDestination ??
    (jsonConsole
      ? undefined
      : pino.transport({
          target: 'pino-pretty',
          options: { colorize: true, singleLine: true, ignore: 'pid,hostname', ...transportOptions },
        }));

  return pino(
    {
      level: level ?? (isTest ? 'silent' : 'info'),
      // An Error under `err` or `error` keeps its `cause` chain, where Drizzle puts the pg error.
      serializers: { err: serializeError, error: serializeError },
      // The one hook that receives a whole line: its message, its bindings and what the serializers and the mixin built.
      hooks: {
        streamWrite: (line) => {
          const fields = redactedFields(line, secretKeys);
          // Looked up per line: a service builds its SDK after its logger.
          if (service) lineLoggerByService.get(service.name)?.emit(toLogRecord(fields));
          return `${JSON.stringify(fields)}\n`;
        },
      },
      // For readers of the console: an exported record takes its trace from the active span.
      mixin() {
        const spanContext = trace.getActiveSpan()?.spanContext();
        return spanContext?.traceId ? { trace_id: spanContext.traceId, span_id: spanContext.spanId } : {};
      },
      formatters: { level: (label) => ({ level: label.toUpperCase() }) },
    },
    destination,
  );
};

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
  const emitAt =
    (severity: Severity): LogFn =>
    (msg, meta) => {
      const { err, ...rest } = meta ?? {};
      logger[severity]({ ...rest, ...(err !== undefined && { err: toError(err) }), msg });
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
