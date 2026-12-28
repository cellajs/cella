// review:unreviewed

import { SpanStatusCode, trace } from '@opentelemetry/api';
import { hrTimeToMilliseconds } from '@opentelemetry/core';
import type { SpanProcessor } from '@opentelemetry/sdk-trace';
import { createOtelSDK, type OtelSDK } from 'shared/telemetry/otel';
import { activeSpanIsSampled, type CleanSpanAttributes, type TraceContext } from 'shared/telemetry/tracing';
import { log, serviceTelemetry } from './pino';

/** Logs ended spans at trace level and ensures `createOtelSDK` creates a tracer provider without an exporter. */
const debugProcessor: SpanProcessor = {
  onStart: () => {},
  onEnd: (span) => {
    const { traceId } = span.spanContext();
    const duration = `${hrTimeToMilliseconds(span.duration)}ms`;
    log.trace(`Span: ${span.name}`, { traceId, duration, status: SpanStatusCode[span.status.code], ...span.attributes });
  },
  forceFlush: () => Promise.resolve(),
  shutdown: () => Promise.resolve(),
};

/** OpenTelemetry SDK instance for `<slug>-cdc`. */
export const otel: OtelSDK = createOtelSDK({
  service: serviceTelemetry,
  spanProcessors: [debugProcessor],
  // Monitors `cdcDb` pool connections only; the replication connection is unpooled.
  pool: { name: 'cdc', load: async () => (await import('./db')).cdcDb.$client },
});

const replicationStatusValues = { stopped: 0, paused: 1, active: 2 } as const;

const meter = otel.meterProvider.getMeter('cdc-health');

meter
  .createObservableGauge('cdc.ws.connected', { description: 'Whether CDC is connected to backend WebSocket (0/1)' })
  .addCallback(async (result) => {
    const { wsClient } = await import('../network/websocket-client');
    result.observe(wsClient.isConnected() ? 1 : 0);
  });

meter
  .createObservableCounter('cdc.ws.messages_sent', { description: 'Total messages sent to backend via WebSocket', unit: '{message}' })
  .addCallback(async (result) => {
    const { wsClient } = await import('../network/websocket-client');
    result.observe(wsClient.messagesSent);
  });

meter
  .createObservableGauge('cdc.replication.failing_for', {
    description: 'How long CDC has read again from its failure; 0 while it reads',
    unit: 's',
  })
  .addCallback(async (result) => {
    const { replicationState } = await import('./replication-state');
    const { failure } = replicationState;
    result.observe(failure ? Math.round((Date.now() - Date.parse(failure.since)) / 1000) : 0);
  });

meter
  .createObservableGauge('cdc.replication.status', { description: 'Replication status (0=stopped, 1=paused, 2=active)' })
  .addCallback(async (result) => {
    const { replicationStatus } = await import('./replication-health-status');
    result.observe(replicationStatusValues[replicationStatus()]);
  });

const tracer = trace.getTracer(serviceTelemetry.name);

/** The errors a sampled span of `withSpan` recorded: their log lines carry `spanHoldsException`. */
const recordedOnSpans = new WeakSet<object>();

/** Whether a sampled span of `withSpan` recorded `error`; never for a thrown value that is no object. */
export const recordedOnSpan = (error: unknown) => typeof error === 'object' && error !== null && recordedOnSpans.has(error);

/** Runs `fn` inside a CDC span and passes its W3C `TraceContext` for cross-service propagation. */
export async function withSpan<T>(name: string, attrs: CleanSpanAttributes, fn: (traceContext: TraceContext) => Promise<T>): Promise<T> {
  return tracer.startActiveSpan(name, async (span) => {
    for (const [key, value] of Object.entries(attrs)) {
      if (value !== null) span.setAttribute(key, value);
    }
    try {
      const { traceId, spanId, traceFlags } = span.spanContext();
      const lsn = attrs['cdc.lsn'];
      const traceContext: TraceContext = { traceId, spanId, traceFlags, cdcTimestamp: Date.now(), lsn: typeof lsn === 'string' ? lsn : undefined };
      const result = await fn(traceContext);
      span.setStatus({ code: SpanStatusCode.OK });
      return result;
    } catch (error) {
      span.setStatus({ code: SpanStatusCode.ERROR, message: error instanceof Error ? error.message : String(error) });
      span.recordException(error instanceof Error ? error : new Error(String(error)));
      if (typeof error === 'object' && error !== null && activeSpanIsSampled()) recordedOnSpans.add(error);
      throw error;
    } finally {
      span.end();
    }
  });
}
