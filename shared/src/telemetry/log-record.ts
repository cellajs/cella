// review:unreviewed

import type { Attributes, Logger, LogRecord } from '@opentelemetry/api';
import { isRecord } from '../utils/as-record.ts';

/** Each service's logger for its log lines, by `service.name`, set when its SDK is built; a service without an entry logs to the console alone. */
export const lineLoggerByService = new Map<string, Logger>();

/** The OTel SeverityNumber of each level label: the lowest number of its range, which the log data model advises. */
const severityNumbers: Record<string, number> = { TRACE: 1, DEBUG: 5, INFO: 9, WARN: 13, ERROR: 17, FATAL: 21 };

/** The OTel log record of a line's fields. It holds no time or trace: emitted inside the log call, it takes that moment and the active span. */
export function toLogRecord(line: Record<string, unknown>): LogRecord {
  const { time, level, hostname, pid, msg, trace_id, span_id, ...fields } = line;
  const label = String(level);
  return {
    body: msg,
    severityNumber: severityNumbers[label] ?? 0,
    severityText: label.toLowerCase(),
    attributes: { ...withExportedIdNames(fields), ...exceptionAttributes(line) },
  };
}

/**
 * Maps camelCase log IDs to OTel span attribute names for log-span correlation.
 * `sessionId` is omitted because `session.id` identifies the browser page load on spans.
 */
const exportedIdNames: Record<string, string | null> = {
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
