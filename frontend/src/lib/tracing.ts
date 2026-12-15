// review:unreviewed

import { type Span, SpanStatusCode } from '@opentelemetry/api';
import type { CleanSpanAttributes, SpanData, TraceContext } from 'shared/telemetry/tracing';
import { isDebugMode } from '~/env';
import { captureHandledError } from '~/lib/monitoring';
import { spanStore, tracer } from '~/lib/otel';
import { settleWithin } from '~/utils/waits';

export type { SpanData };

export const getSpans = (): SpanData[] => spanStore.getSpans();

export const subscribeToSpans = (callback: (spans: SpanData[]) => void): (() => void) => spanStore.subscribe(callback);

export const clearSpans = (): void => spanStore.clear();

function applyAttributes(span: Span, attributes: CleanSpanAttributes): void {
  for (const [key, value] of Object.entries(attributes)) {
    if (value !== null) span.setAttribute(key, value);
  }
}

function failSpan(span: Span, error: unknown): void {
  const exception = error instanceof Error ? error : new Error(String(error));
  span.recordException(exception);
  span.setStatus({ code: SpanStatusCode.ERROR, message: exception.message });
}

function traceContext(span: Span): TraceContext {
  const { traceId, spanId } = span.spanContext();
  return { traceId, spanId, cdcTimestamp: Date.now() };
}

export const withSpanSync = <T>(name: string, attributes: CleanSpanAttributes, fn: (context: TraceContext) => T): T => {
  const span = tracer.startSpan(name);
  applyAttributes(span, attributes);
  try {
    const result = fn(traceContext(span));
    span.setStatus({ code: SpanStatusCode.OK });
    return result;
  } catch (error) {
    failSpan(span, error);
    throw error;
  } finally {
    span.end();
  }
};

/** For a failure the app caught and continued from: a failed `client.<name>` span for the devtools, then the monitoring capture. */
export const reportHandledError = (name: string, error: unknown, attributes: CleanSpanAttributes = {}): void => {
  const span = tracer.startSpan(`client.${name}`);
  applyAttributes(span, attributes);
  failSpan(span, error);
  span.end();
  captureHandledError(name, error, attributes);
};

export const reportUnanswered = (step: string, ms: number): void => {
  console.warn(`[${step}] No answer within ${ms} ms`);
  reportHandledError('unanswered', new Error(`${step} did not answer within ${ms} ms`), { step });
};

/** Never rejects: resolves true only when the step succeeds within `ms`. */
export const settleOrReport = async (step: string, ms: number, promise: Promise<unknown>): Promise<boolean> => {
  const succeeded = promise.then(
    () => true,
    (error) => {
      console.error(`[${step}]`, error);
      return false;
    },
  );
  if (await settleWithin(ms, succeeded)) return succeeded;
  reportUnanswered(step, ms);
  return false;
};

if (isDebugMode) console.debug('[tracing] Frontend OTel tracing initialized');
