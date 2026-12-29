// review:unreviewed

import { type SpanOptions, SpanStatusCode, trace } from '@opentelemetry/api';
import { hrTimeToMilliseconds } from '@opentelemetry/core';
import type { SpanProcessor } from '@opentelemetry/sdk-trace';
import { createOtelSDK, type OtelSDK } from 'shared/telemetry/otel';
import { activeSpanRecords } from 'shared/telemetry/tracing';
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

meter.createObservableGauge('cdc.replication.status', { description: 'Whether CDC reads the replication slot (0/1)' }).addCallback(async (result) => {
  const { replicationState } = await import('./replication-state');
  result.observe(replicationState.subscribed ? 1 : 0);
});

// The global provider belongs to the API when its process hosts CDC.
const tracer = (otel.tracerProvider ?? trace).getTracer(serviceTelemetry.name);

/** The errors a span of `withSpan` recorded: their log lines carry `spanHoldsException`. */
const recordedOnSpans = new WeakSet<object>();

/** Whether a span of `withSpan` recorded `error`; never for a thrown value that is no object. */
export const recordedOnSpan = (error: unknown) => typeof error === 'object' && error !== null && recordedOnSpans.has(error);

/** Runs `fn` inside a span under CDC's own service name, and records its failure on the span. */
export async function withSpan<T>(name: string, options: SpanOptions, fn: () => Promise<T>): Promise<T> {
  return tracer.startActiveSpan(name, options, async (span) => {
    try {
      return await fn();
    } catch (error) {
      span.setStatus({ code: SpanStatusCode.ERROR, message: error instanceof Error ? error.message : String(error) });
      span.recordException(error instanceof Error ? error : new Error(String(error)));
      if (typeof error === 'object' && error !== null && activeSpanRecords()) recordedOnSpans.add(error);
      throw error;
    } finally {
      span.end();
    }
  });
}
