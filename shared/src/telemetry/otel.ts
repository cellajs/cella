import { randomUUID } from 'node:crypto';
import process from 'node:process';
import { context, DiagConsoleLogger, diag, logs, propagation, SpanKind, type TextMapPropagator, trace } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import {
  CompositePropagator,
  diagLogLevelFromString,
  getNumberFromEnv,
  getStringFromEnv,
  W3CBaggagePropagator,
  W3CTraceContextPropagator,
} from '@opentelemetry/core';
import { OTLPLogExporter } from '@opentelemetry/exporter-logs-otlp-http';
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-http';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { registerInstrumentations } from '@opentelemetry/instrumentation';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { PgInstrumentation } from '@opentelemetry/instrumentation-pg';
import { RuntimeNodeInstrumentation } from '@opentelemetry/instrumentation-runtime-node';
import { UndiciInstrumentation } from '@opentelemetry/instrumentation-undici';
import { BatchLogRecordProcessor, LoggerProvider, type LogRecordExporter, SimpleLogRecordProcessor } from '@opentelemetry/sdk-logs';
import type { MeterProvider } from '@opentelemetry/sdk-metrics';
import { AggregationTemporality, InstrumentType, PeriodicExportingMetricReader, MeterProvider as SdkMeterProvider } from '@opentelemetry/sdk-metrics';
import {
  AlwaysOffSampler,
  AlwaysOnSampler,
  BatchSpanProcessor,
  ParentBasedSampler,
  type Sampler,
  SamplingDecision,
  type SpanExporter,
  type SpanProcessor,
  TraceIdRatioBasedSampler,
  TracerProvider,
} from '@opentelemetry/sdk-trace';
import { ATTR_SERVICE_INSTANCE_ID, ATTR_SERVICE_NAME, ATTR_SERVICE_VERSION } from '@opentelemetry/semantic-conventions';
import { appConfig } from '../config-builder/app-config.ts';
import { serviceResource } from './otel-resource.ts';
import type { OtlpSignal, OtlpSink } from './otlp-sink.ts';
import { type ObservedPool, registerPoolMetrics } from './pool-metrics.ts';
import { registerProcessMetrics } from './process-metrics.ts';
import { createRedactingSpanProcessor } from './tracing/redacting-span-processor.ts';

/**
 * Adding an instrumentation also needs its package in each workspace whose bundle keeps @opentelemetry external.
 * A listener on request or response events of a `tracedPorts` port runs untraced: bind it to the handler's context.
 * instrumentation-pino is left out on purpose: the `mixin` of `createLogger` already stamps the trace ids on each line.
 */
const instrumentations = (tracedPorts: readonly number[]) => [
  new HttpInstrumentation({
    ignoreIncomingRequestHook: ({ socket }) => socket.localPort !== undefined && tracedPorts.includes(socket.localPort),
  }),
  new UndiciInstrumentation(),
  new PgInstrumentation({ requireParentSpan: true }),
];

const exportOffMsg = '[otel] no OTEL_EXPORTER_OTLP_ENDPOINT set: telemetry export is off';

// A connection refused on both of a host's addresses is an `AggregateError` with an empty message.
const errorText = (err: unknown): string =>
  err instanceof AggregateError ? err.errors.map(errorText).join(', ') : err instanceof Error ? err.message : String(err);

// One id per process, shared by every SDK it makes: a monitor tells two machines of one service apart by it.
const serviceInstanceId = randomUUID();

// Under cumulative temporality a gauge keeps exporting a value its callback stopped observing, e.g. a dropped slot's.
class LatestGaugeExporter extends OTLPMetricExporter {
  override selectAggregationTemporality(instrumentType: InstrumentType): AggregationTemporality {
    if (instrumentType === InstrumentType.OBSERVABLE_GAUGE) return AggregationTemporality.DELTA;
    return super.selectAggregationTemporality(instrumentType);
  }
}

// A client's baggage reaches this service's spans and never an outgoing request.
const baggagePropagator = new W3CBaggagePropagator();
const inboundBaggagePropagator: TextMapPropagator = {
  inject: () => {},
  extract: (activeContext, carrier, getter) => baggagePropagator.extract(activeContext, carrier, getter),
  fields: () => [],
};

/** Records every request this service serves, even one its client flags not sampled: the span records who made it. */
const requestsRecorded: Sampler = {
  shouldSample: (_context, _traceId, _name, kind) => ({
    decision: kind === SpanKind.SERVER ? SamplingDecision.RECORD_AND_SAMPLED : SamplingDecision.NOT_RECORD,
  }),
  toString: () => 'RequestsRecorded',
};

const samplerFromEnv = (): Sampler => {
  const ratio = () => {
    const value = getNumberFromEnv('OTEL_TRACES_SAMPLER_ARG');
    return value !== undefined && value >= 0 && value <= 1 ? value : 1;
  };
  switch (getStringFromEnv('OTEL_TRACES_SAMPLER')) {
    case 'always_on':
      return new AlwaysOnSampler();
    case 'always_off':
      return new AlwaysOffSampler();
    case 'parentbased_always_on':
      return new ParentBasedSampler({ root: new AlwaysOnSampler() });
    case 'parentbased_always_off':
      return new ParentBasedSampler({ root: new AlwaysOffSampler() });
    case 'traceidratio':
      return new TraceIdRatioBasedSampler(ratio());
    case 'parentbased_traceidratio':
      return new ParentBasedSampler({ root: new TraceIdRatioBasedSampler(ratio()) });
    default:
      return new ParentBasedSampler({ root: new AlwaysOnSampler(), remoteParentNotSampled: requestsRecorded });
  }
};

export interface OtelSDKOptions {
  serviceName: string;
  /** Release identifier reported as `service.version`; left off the resource when absent. */
  serviceVersion?: string;
  /** Where traces, metrics and logs go, from `resolveOtlpSink`. Absent, nothing is exported. */
  sink?: OtlpSink;
  /** Metric export interval in ms (default: 60000, 5000 in development); `OTEL_METRIC_EXPORT_INTERVAL` wins. */
  metricIntervalMs?: number;
  /** Defaults to false in development, for fast hot restarts. */
  flushOnShutdown?: boolean;
  /** Enable the instrumentations `instrumentations()` lists (default: true). */
  autoInstrumentations?: boolean;
  /** Ports whose app lifts the tracing suppression and opens each request's span itself (default: none). */
  tracedPorts?: readonly number[];
  /** Additional span processors (e.g. SpanStoreProcessor for devtools/debug logging). */
  spanProcessors?: SpanProcessor[];
  // instrumentation-pg miscounts connections once a process holds two pools.
  /** The service's main database pool, whose connections `start()` reports. */
  pool?: ObservedPool;
  /** Receives finished spans; defaults to an OTLP exporter for the sink. */
  traceExporter?: SpanExporter;
}

export interface OtelSDK {
  /** Absent when nothing is exported and no local span processor is set. */
  tracerProvider: TracerProvider | undefined;
  meterProvider: MeterProvider;
  /** Milliseconds a metric callback may run before its collection goes on without it. */
  callbackTimeoutMs: number;
  start: () => void;
  shutdown: () => Promise<void>;
  /** Exports the spans and log records still batched, also when `flushOnShutdown` is false. */
  forceFlush: () => Promise<void>;
  verifyConnection: () => Promise<void>;
}

/**
 * Tracer, meter and logger providers for one service, registered globally with the instrumentations by `start()`.
 * Log lines reach the sink through the pino transport (`otel-log-transport.ts`), which builds the same resource.
 */
export function createOtelSDK(options: OtelSDKOptions): OtelSDK {
  const {
    serviceName,
    serviceVersion,
    sink,
    // A minute, the finest step a monitor keeps a series in.
    metricIntervalMs = appConfig.mode === 'development' ? 5000 : 60_000,
    flushOnShutdown = appConfig.mode !== 'development',
    autoInstrumentations = true,
    tracedPorts = [],
    spanProcessors = [],
    pool,
  } = options;

  const exportTimeoutMs = appConfig.mode === 'development' ? 1000 : 10000;
  // Gzip keeps a full batch of 512 spans under a receiver's 1 MiB body limit; set before the exporters are made.
  // biome-ignore lint/style/noProcessEnv: the OTel exporters read this env var themselves; writing it is the only way to pass the setting through
  process.env.OTEL_EXPORTER_OTLP_COMPRESSION ??= 'gzip';
  // `PeriodicExportingMetricReader` leaves `OTEL_METRIC_EXPORT_INTERVAL` to the Node SDK: read it here.
  const intervalFromEnv = getNumberFromEnv('OTEL_METRIC_EXPORT_INTERVAL');
  const metricExportIntervalMs = intervalFromEnv !== undefined && intervalFromEnv > 0 ? intervalFromEnv : metricIntervalMs;

  const resource = serviceResource({
    [ATTR_SERVICE_NAME]: serviceName,
    [ATTR_SERVICE_INSTANCE_ID]: serviceInstanceId,
    ...(serviceVersion && { [ATTR_SERVICE_VERSION]: serviceVersion }),
    'deployment.environment.name': appConfig.mode,
  });

  const exporterOptions = sink ? (signal: OtlpSignal) => ({ ...sink(signal), timeoutMillis: exportTimeoutMs }) : undefined;

  // The reader's export timeout also bounds each metric callback.
  const callbackTimeoutMs = Math.min(exportTimeoutMs, metricExportIntervalMs);
  const metricReader = exporterOptions
    ? new PeriodicExportingMetricReader({
        exporter: new LatestGaugeExporter(exporterOptions('metrics')),
        exportIntervalMillis: metricExportIntervalMs,
        exportTimeoutMillis: callbackTimeoutMs,
      })
    : undefined;

  // Present even with export off: callers register gauges unconditionally and the observations go nowhere.
  const meterProvider = new SdkMeterProvider({ readers: metricReader ? [metricReader] : [], resource });

  const traceExporter = options.traceExporter ?? (exporterOptions ? new OTLPTraceExporter(exporterOptions('traces')) : undefined);

  // Probes the log path in `verifyConnection`, and exports the Logs API's records.
  const logExporter = exporterOptions ? new OTLPLogExporter(exporterOptions('logs')) : undefined;
  const loggerProvider = new LoggerProvider({
    resource,
    processors: logExporter ? [new BatchLogRecordProcessor({ exporter: logExporter, scheduledDelayMillis: 5000 })] : [],
  });

  if (!traceExporter && spanProcessors.length === 0) {
    return {
      tracerProvider: undefined,
      meterProvider,
      callbackTimeoutMs,
      start: () => logs.setGlobalLoggerProvider(loggerProvider),
      shutdown: async () => {
        if (flushOnShutdown) await Promise.all([meterProvider.shutdown(), loggerProvider.shutdown()]);
      },
      forceFlush: () => loggerProvider.forceFlush(),
      verifyConnection: async () => console.info(exportOffMsg),
    };
  }

  // Stable HTTP semantic conventions, set before the instrumentations are constructed.
  if (autoInstrumentations) {
    // biome-ignore lint/style/noProcessEnv: the OTel SDK reads this env var itself; writing it is the only way to pass the setting through
    process.env.OTEL_SEMCONV_STABILITY_OPT_IN ??= 'http';
  }

  const otelLogLevel = getStringFromEnv('OTEL_LOG_LEVEL');
  if (otelLogLevel) diag.setLogger(new DiagConsoleLogger(), { logLevel: diagLogLevelFromString(otelLogLevel) });

  // Constructed now so they hook module loading before the services import http, undici and pg.
  const instrumentationList = autoInstrumentations ? instrumentations(tracedPorts) : [];

  const tracerProvider = new TracerProvider({
    resource,
    sampler: samplerFromEnv(),
    // Redaction runs first, so every later processor and the exporter read the redacted span.
    spanProcessors: [
      createRedactingSpanProcessor(),
      ...spanProcessors,
      ...(traceExporter ? [new BatchSpanProcessor({ exporter: traceExporter })] : []),
    ],
  });

  function start(): void {
    registerInstrumentations({ instrumentations: instrumentationList });
    // Only a started SDK registers these meters: a process reports its runtime and pool once, under one service name.
    if (metricReader) {
      new RuntimeNodeInstrumentation().setMeterProvider(meterProvider);
      registerProcessMetrics(meterProvider.getMeter('process'));
      if (pool) registerPoolMetrics(meterProvider.getMeter('db-pool'), pool);
    }
    const contextManager = new AsyncLocalStorageContextManager();
    contextManager.enable();
    context.setGlobalContextManager(contextManager);
    propagation.setGlobalPropagator(new CompositePropagator({ propagators: [new W3CTraceContextPropagator(), inboundBaggagePropagator] }));
    trace.setGlobalTracerProvider(tracerProvider);
    logs.setGlobalLoggerProvider(loggerProvider);
  }

  async function runWithTimeout(operation: Promise<unknown>, label: string): Promise<void> {
    const shutdownTimeoutMs = 10_000;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        console.warn(`[otel] ${serviceName}: ${label} timed out after ${shutdownTimeoutMs}ms`);
        resolve();
      }, shutdownTimeoutMs);
      if (typeof timer.unref === 'function') timer.unref();

      operation.then(
        () => {
          clearTimeout(timer);
          resolve();
        },
        (err) => {
          clearTimeout(timer);
          reject(err);
        },
      );
    });
  }

  async function shutdown(): Promise<void> {
    if (!flushOnShutdown) return;
    await runWithTimeout(Promise.all([tracerProvider.shutdown(), meterProvider.shutdown(), loggerProvider.shutdown()]), 'shutdown');
  }

  async function forceFlush(): Promise<void> {
    await runWithTimeout(Promise.all([tracerProvider.forceFlush(), loggerProvider.forceFlush()]), 'flush');
  }

  async function verifyConnection(): Promise<void> {
    if (!traceExporter || !logExporter) {
      console.info(exportOffMsg);
      return;
    }
    try {
      // The processor hands a failed export to OTel's error handler, which logs nothing by default.
      const result = await new Promise<{ code: number; error?: Error }>((resolve) => {
        const probeExporter: LogRecordExporter = {
          export: (records, done) =>
            logExporter.export(records, (exportResult) => {
              done(exportResult);
              resolve(exportResult);
            }),
          forceFlush: () => Promise.resolve(),
          shutdown: () => Promise.resolve(),
        };
        const verifyLogProvider = new LoggerProvider({
          resource,
          processors: [new SimpleLogRecordProcessor({ exporter: probeExporter })],
        });
        verifyLogProvider.getLogger(serviceName).emit({
          // Matches the pino transport's level fields; 9 is SeverityNumber.INFO, inlined to avoid importing api-logs.
          severityNumber: 9,
          severityText: 'info',
          body: `[otel] ${serviceName} initialized`,
        });
      });
      // 0 is ExportResultCode.SUCCESS, inlined like the severity.
      if (result.code !== 0) throw result.error ?? new Error('export rejected');
    } catch (err) {
      console.error(`[otel] ${serviceName}: Failed to export to ingest:`, errorText(err));
    }
  }

  return { tracerProvider, meterProvider, callbackTimeoutMs, start, shutdown, forceFlush, verifyConnection };
}
