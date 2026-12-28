// review:unreviewed

import { type Context, ROOT_CONTEXT, type SpanContext, TraceFlags, trace } from '@opentelemetry/api';

/** No undefined values. */
export type CleanSpanAttributes = Record<string, string | number | boolean | null>;

/** The context to start a child of a span that ran in another process; `traceFlags` carries that span's sampling decision. */
export function remoteParentContext({ traceId, spanId, traceFlags }: Pick<SpanContext, 'traceId' | 'spanId' | 'traceFlags'>): Context {
  return trace.setSpanContext(ROOT_CONTEXT, { traceId, spanId, traceFlags, isRemote: true });
}

/** Whether the active span records and is sampled: an exception it records reaches the sink on it. */
export const activeSpanIsSampled = (): boolean => {
  const span = trace.getActiveSpan();
  return !!span?.isRecording() && (span.spanContext().traceFlags & TraceFlags.SAMPLED) !== 0;
};
