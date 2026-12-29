// review:unreviewed

import { type Context, ROOT_CONTEXT, type SpanContext, trace } from '@opentelemetry/api';

/** No undefined values. */
export type CleanSpanAttributes = Record<string, string | number | boolean | null>;

/** The context to start a child of a span that ran in another process. */
export function remoteParentContext({ traceId, spanId, traceFlags }: Pick<SpanContext, 'traceId' | 'spanId' | 'traceFlags'>): Context {
  return trace.setSpanContext(ROOT_CONTEXT, { traceId, spanId, traceFlags, isRemote: true });
}

/** Whether the active span records: an exception it records reaches the sink on it. */
export const activeSpanRecords = (): boolean => !!trace.getActiveSpan()?.isRecording();
