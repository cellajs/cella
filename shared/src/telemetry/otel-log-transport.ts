// review:unreviewed

import process from 'node:process';
import type { Transform } from 'node:stream';
import type { Attributes } from '@opentelemetry/api';
import { context, trace } from '@opentelemetry/api';
import { OTLPLogExporter } from '@opentelemetry/exporter-logs-otlp-http';
import { BatchLogRecordProcessor, LoggerProvider } from '@opentelemetry/sdk-logs';
import build from 'pino-abstract-transport';
import { isRecord } from '../utils/as-record.ts';
import { serviceResource } from './otel-resource.ts';

export interface OtelLogTransportOptions {
  resourceAttributes: Attributes;
  /** The sink's options for the logs signal (`OtlpSink`); empty when the exporter reads the standard OTLP variables. */
  exporterOptions: { url?: string; headers?: Record<string, string> };
  /** False drops the last batch, and the process ends without waiting for its export. */
  flushOnClose: boolean;
}

/** The config pino sends a transport before the first line. */
interface PinoConfig {
  messageKey: string;
  levels: { labels: Record<number, string> };
}

/** A line as pino writes it: `time` in epoch milliseconds, a numeric `level`, and the message a string under `messageKey`. */
type PinoLine = Record<string, unknown> & { time: number; level: number };

/** The OTel SeverityNumber of each pino level: the lowest number of its range, which the log data model advises. */
const severityNumbers: Record<number, number> = { 10: 1, 20: 5, 30: 9, 40: 13, 50: 17, 60: 21 };

/** A line's `err` or `error` as `exception.*` attributes, typed the way a span's `recordException` types it. */
export function exceptionAttributes(line: Record<string, unknown>): Attributes {
  const error = line.err ?? line.error;
  if (!isRecord(error)) return {};
  const { code, name, type, message, stack } = error;
  const exceptionType =
    code !== undefined && code !== null && code !== '' ? String(code) : typeof name === 'string' ? name : typeof type === 'string' ? type : undefined;
  return {
    ...(exceptionType && { 'exception.type': exceptionType }),
    ...(typeof message === 'string' && message && { 'exception.message': message }),
    ...(typeof stack === 'string' && { 'exception.stacktrace': stack }),
  };
}

/**
 * The span attribute names a line's camelCase ids export under: a monitor joins logs and spans by them.
 * `sessionId` is never exported: `session.id` names the page load on spans and in the browser.
 */
const exportedIdNames: Record<string, string | null> = {
  tenantId: 'tenant.id',
  tenantKind: 'tenant.kind',
  organizationId: 'organization.id',
  userId: 'user.id',
  requestId: 'request.id',
  sessionId: null,
};

function withExportedIdNames(fields: Attributes): Attributes {
  const attributes: Attributes = {};
  for (const [key, value] of Object.entries(fields)) {
    const exported = Object.hasOwn(exportedIdNames, key) ? exportedIdNames[key] : key;
    if (exported === key || (exported && !Object.hasOwn(fields, exported))) attributes[exported] = value;
  }
  return attributes;
}

/** The OTel log record of a pino line, in the trace whose ids `createLogger`'s mixin stamped on the line. */
export function toLogRecord(line: Record<string, unknown>, { messageKey, levels }: PinoConfig) {
  const { time, level, hostname, pid, [messageKey]: body, trace_id, span_id, trace_flags, ...fields } = line as PinoLine;
  const linked = typeof trace_id === 'string' && typeof span_id === 'string' && typeof trace_flags === 'number';
  return {
    timestamp: time,
    body: body as string,
    severityNumber: severityNumbers[level] ?? 0,
    severityText: levels.labels[level],
    attributes: { ...withExportedIdNames(fields as Attributes), ...exceptionAttributes(line) },
    context: linked
      ? trace.setSpanContext(context.active(), { traceId: trace_id, spanId: span_id, traceFlags: trace_flags, isRemote: true })
      : context.active(),
  };
}

/** The pino transport that ships log lines to the OTLP sink; each service build emits it as its own bundle entry. */
export default async function otelLogTransport({ resourceAttributes, exporterOptions, flushOnClose }: OtelLogTransportOptions) {
  // Gzip, the compression ./otel.ts sets for traces and metrics.
  // biome-ignore lint/style/noProcessEnv: the OTel exporter reads this env var itself; writing it is the only way to pass the setting through
  process.env.OTEL_EXPORTER_OTLP_COMPRESSION ??= 'gzip';
  const provider = new LoggerProvider({
    resource: serviceResource(resourceAttributes),
    processors: [new BatchLogRecordProcessor({ exporter: new OTLPLogExporter(exporterOptions) })],
  });
  // An empty name keeps the SDK's default scope (`unknown`), the scope pino's records carry in the sink.
  const logger = provider.getLogger('');

  return build(
    async (source) => {
      const config = source as Transform & PinoConfig;
      for await (const line of source) logger.emit(toLogRecord(line, config));
    },
    {
      close: async () => {
        if (flushOnClose) await provider.shutdown();
      },
      expectPinoConfig: true,
    },
  );
}
