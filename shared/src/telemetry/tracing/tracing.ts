// review:unreviewed

import { type Context, ROOT_CONTEXT, TraceFlags, trace } from '@opentelemetry/api';

/** No undefined values. */
export type CleanSpanAttributes = Record<string, string | number | boolean | null>;

/** An OTel span converted for the span store; times are epoch milliseconds, here and in `events`. */
export interface SpanData {
  traceId: string;
  spanId: string;
  name: string;
  startTime: number;
  endTime: number;
  durationMs: number;
  attributes: CleanSpanAttributes;
  status: 'ok' | 'error' | 'unset';
  events: SpanEvent[];
  parentSpanId?: string;
}

export interface SpanEvent {
  name: string;
  time: number;
  attributes?: Record<string, unknown>;
}

export interface TraceContext {
  traceId: string;
  spanId: string;
  /** W3C trace flags of the span, so a process that continues the trace keeps its sampling decision. */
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
