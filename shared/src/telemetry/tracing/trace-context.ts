// review:unreviewed

import { type Context, ROOT_CONTEXT, TraceFlags, trace } from '@opentelemetry/api';

/** No undefined values. */
export type CleanSpanAttributes = Record<string, string | number | boolean | null>;

export interface TraceContext {
  traceId: string;
  spanId: string;
  /** W3C trace flags preserving the sampling decision across process boundaries. */
  traceFlags?: number;
  /** When the context was built, in epoch milliseconds. */
  cdcTimestamp: number;
  lsn?: string;
}

/** The context to start a child of a span that ran in another process; a parent without flags counts as sampled. */
export function remoteParentContext(parent: Pick<TraceContext, 'traceId' | 'spanId' | 'traceFlags'>): Context {
  const { traceId, spanId, traceFlags = TraceFlags.SAMPLED } = parent;
  return trace.setSpanContext(ROOT_CONTEXT, { traceId, spanId, traceFlags, isRemote: true });
}

/** Whether the active span records and is sampled: an exception it records reaches the sink on it. */
export const activeSpanIsSampled = (): boolean => {
  const span = trace.getActiveSpan();
  return !!span?.isRecording() && (span.spanContext().traceFlags & TraceFlags.SAMPLED) !== 0;
};
