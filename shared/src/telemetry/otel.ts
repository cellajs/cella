// review:unreviewed

import { randomUUID } from 'node:crypto';
import process from 'node:process';
import { context, DiagConsoleLogger, diag, type Logger, logs, propagation, type TextMapPropagator, trace } from '@opentelemetry/api';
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
import { type Instrumentation, registerInstrumentations } from '@opentelemetry/instrumentation';
import { RuntimeNodeInstrumentation } from '@opentelemetry/instrumentation-runtime-node';
import { BatchLogRecordProcessor, LoggerProvider, type LogRecordExporter, SimpleLogRecordProcessor } from '@opentelemetry/sdk-logs';
import type { MeterProvider } from '@opentelemetry/sdk-metrics';
import { AggregationTemporality, InstrumentType, PeriodicExportingMetricReader, MeterProvider as SdkMeterProvider } from '@opentelemetry/sdk-metrics';
import { AlwaysOnSampler, BatchSpanProcessor, type SpanExporter, type SpanProcessor, TracerProvider } from '@opentelemetry/sdk-trace';
import { ATTR_SERVICE_INSTANCE_ID, ATTR_SERVICE_NAME, ATTR_SERVICE_VERSION } from '@opentelemetry/semantic-conventions';
import { appConfig } from '../config-builder/app-config.ts';
import { lineLoggerByService } from './log-record.ts';
import { serviceResource } from './otel-resource.ts';
import type { OtlpSignal } from './otlp-sink.ts';
import { type ObservedPool, registerPoolMetrics } from './pool-metrics.ts';
import { registerProcessMetrics } from './process-metrics.ts';
import { createRedactingLogRecordProcessor, createRedactingSpanProcessor } from './redacting-processors.ts';
import type { ServiceTelemetry } from './service-name.ts';

const exportOffMsg = '[otel] telemetry export is off: set OTEL_EXPORTER_OTLP_ENDPOINT, or monitoring.otlpEndpoint and OTEL_EXPORTER_OTLP_HEADERS';

// Multi-address connection failures produce an `AggregateError` with an empty message.
const errorText = (err: unknown): string =>
  err instanceof AggregateError ? err.errors.map(errorText).join(', ') : err instanceof Error ? err.message : String(err);

// One id per process, shared by every SDK it makes: a monitor tells two machines of one service apart by it.
const serviceInstanceId = randomUUID();

/** Milliseconds the export of the app's counts may take in every mode: a large count outlasts development's 1 s. */
const countsExportTimeoutMs = 10_000;
let startedCountsProvider: LoggerProvider | undefined;
/** The logger of the app's counts record, of the SDK `start()` registered last; undefined while no counts exporter runs. */
export const appCountsLogger = (): Logger | undefined => startedCountsProvider?.getLogger('app-counts');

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

export interface OtelSDKOptions {
  service: ServiceTelemetry;
  /** Registered by `start()` when spans are recorded; each hooks module loading from its construction on. */
  instrumentations?: Instrumentation[];
  /** Span processors that run after redaction and before the exporter. */
  spanProcessors?: SpanProcessor[];
  // instrumentation-pg miscounts connections once a process holds two pools.
  /** The service's main database pool, reported from the SDK's construction on. */
  pool?: ObservedPool;
  /** Receives finished spans; defaults to an OTLP exporter for the sink. */
  traceExporter?: SpanExporter;
  /**
   * Receives the log records of the Logs API and the app's counts. Defaults to an OTLP exporter for the sink; tests
   * pass an in-memory one.
   */
  logRecordExporter?: LogRecordExporter;
}

export interface OtelSDK {
  /** Absent when nothing is exported and no local span processor is set. */
  tracerProvider: TracerProvider | undefined;
  meterProvider: MeterProvider;
  /** For the records a service emits itself, such as named events: they carry its `service.name` in any process. */
  loggerProvider: LoggerProvider;
  /** Milliseconds a metric callback may run before its collection goes on without it. */
  callbackTimeoutMs: number;
  start: () => void;
  shutdown: () => Promise<void>;
  /** Exports the spans and log records still batched, also in development, whose shutdown skips the flush. */
  forceFlush: () => Promise<void>;
  verifyConnection: () => Promise<void>;
}

/**
 * Tracer, meter and logger providers for one service, registered globally with the instrumentations by `start()`.
 * The service's log lines are exported from the SDK's construction on, through `lineLoggerByService`.
 */
export function createOtelSDK(options: OtelSDKOptions): OtelSDK {
  const { service, instrumentations = [], spanProcessors = [], pool } = options;
  const { name: serviceName, version: serviceVersion, sink } = service;
  // A development restart skips the flush, for fast hot restarts.
  const flushOnShutdown = appConfig.mode !== 'development';

  // Development too: a local collector behind a dev proxy responds only once it has started.
  const exportTimeoutMs = 10_000;
  // Gzip keeps a full batch of 512 spans under a receiver's 1 MiB body limit; set before the exporters are made.
  // biome-ignore lint/style/noProcessEnv: the OTel exporters read this env var themselves; writing it is the only way to pass the setting through
  process.env.OTEL_EXPORTER_OTLP_COMPRESSION ??= 'gzip';
  // `PeriodicExportingMetricReader` does not read `OTEL_METRIC_EXPORT_INTERVAL` directly.
  const intervalFromEnv = getNumberFromEnv('OTEL_METRIC_EXPORT_INTERVAL');
  // Else a minute, the finest step a monitor keeps a series in.
  const defaultIntervalMs = appConfig.mode === 'development' ? 5000 : 60_000;
  const metricExportIntervalMs = intervalFromEnv !== undefined && intervalFromEnv > 0 ? intervalFromEnv : defaultIntervalMs;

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
  // Before `start()`: the API process never starts the SDK of a CDC or Yjs relay it runs.
  if (metricReader && pool) registerPoolMetrics(meterProvider.getMeter('db-pool'), pool);

  const traceExporter = options.traceExporter ?? (exporterOptions ? new OTLPTraceExporter(exporterOptions('traces')) : undefined);

  // Probes the log path in `verifyConnection`, and exports the Logs API's records.
  const logExporter = exporterOptions ? new OTLPLogExporter(exporterOptions('logs')) : undefined;
  const logRecordExporter = options.logRecordExporter ?? logExporter;
  const loggerProvider = new LoggerProvider({
    resource,
    // Redaction runs first. The queue takes the named events of a large member import; a record past it is dropped without a log line.
    processors: logRecordExporter
      ? [createRedactingLogRecordProcessor(), new BatchLogRecordProcessor({ exporter: logRecordExporter, maxQueueSize: 20_000 })]
      : [],
  });
  if (logRecordExporter) lineLoggerByService.set(serviceName, loggerProvider.getLogger(serviceName));
  // Each export holds one counts record: a collector rejecting it does not drop other records.
  const countsExporter =
    options.logRecordExporter ?? (exporterOptions && new OTLPLogExporter({ ...exporterOptions('logs'), timeoutMillis: countsExportTimeoutMs }));
  const countsProvider =
    countsExporter &&
    new LoggerProvider({ resource, processors: [createRedactingLogRecordProcessor(), new SimpleLogRecordProcessor({ exporter: countsExporter })] });

  if (!traceExporter && spanProcessors.length === 0) {
    return {
      tracerProvider: undefined,
      meterProvider,
      loggerProvider,
      callbackTimeoutMs,
      start: () => {
        logs.setGlobalLoggerProvider(loggerProvider);
        startedCountsProvider = countsProvider;
      },
      shutdown: async () => {
        if (flushOnShutdown) await Promise.all([meterProvider.shutdown(), loggerProvider.shutdown(), countsProvider?.shutdown()]);
      },
      forceFlush: async () => {
        await Promise.all([loggerProvider.forceFlush(), countsProvider?.forceFlush()]);
      },
      verifyConnection: async () => console.info(exportOffMsg),
    };
  }

  const otelLogLevel = getStringFromEnv('OTEL_LOG_LEVEL');
  if (otelLogLevel) diag.setLogger(new DiagConsoleLogger(), { logLevel: diagLogLevelFromString(otelLogLevel) });

  const tracerProvider = new TracerProvider({
    resource,
    // A monitor counts requests, users and rejections from spans: a caller's `traceparent` flag switches none off.
    sampler: new AlwaysOnSampler(),
    // Redaction runs first; downstream processors and the exporter see only redacted spans.
    spanProcessors: [
      createRedactingSpanProcessor(),
      ...spanProcessors,
      ...(traceExporter ? [new BatchSpanProcessor({ exporter: traceExporter })] : []),
    ],
  });

  function start(): void {
    registerInstrumentations({ instrumentations });
    // Only a started SDK registers these meters: a process reports its runtime once, under one service name.
    if (metricReader) {
      new RuntimeNodeInstrumentation().setMeterProvider(meterProvider);
      registerProcessMetrics(meterProvider.getMeter('process'));
    }
    const contextManager = new AsyncLocalStorageContextManager();
    contextManager.enable();
    context.setGlobalContextManager(contextManager);
    propagation.setGlobalPropagator(new CompositePropagator({ propagators: [new W3CTraceContextPropagator(), inboundBaggagePropagator] }));
    trace.setGlobalTracerProvider(tracerProvider);
    logs.setGlobalLoggerProvider(loggerProvider);
    startedCountsProvider = countsProvider;
  }

  async function runWithTimeout(operation: Promise<unknown>, label: string): Promise<void> {
    // A collector that takes no export must not hold a stopping service until its forced exit (`service-lifecycle.ts`).
    const exportWaitMs = 1500;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        console.warn(`[otel] ${serviceName}: ${label} timed out after ${exportWaitMs}ms`);
        resolve();
      }, exportWaitMs);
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
    const counts = countsProvider?.shutdown();
    await runWithTimeout(Promise.all([tracerProvider.shutdown(), meterProvider.shutdown(), loggerProvider.shutdown(), counts]), 'shutdown');
  }

  async function forceFlush(): Promise<void> {
    const counts = countsProvider?.forceFlush();
    await runWithTimeout(Promise.all([tracerProvider.forceFlush(), loggerProvider.forceFlush(), counts]), 'flush');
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
          // Matches the level fields of a log line (`toLogRecord`); 9 is SeverityNumber.INFO, inlined to avoid importing api-logs.
          severityNumber: 9,
          severityText: 'info',
          body: `[otel] ${serviceName} initialized`,
        });
      });
      // 0 is ExportResultCode.SUCCESS, inlined like the severity.
      if (result.code !== 0) throw result.error ?? new Error('export rejected');
    } catch (err) {
      // Locally, ECONNREFUSED means no OTLP collector is running.
      const notRunning = appConfig.isLocal && err instanceof Error && 'code' in err && err.code === 'ECONNREFUSED';
      if (notRunning) console.info(`[otel] ${serviceName}: nothing listens at the OTLP endpoint, telemetry is dropped`);
      else console.error(`[otel] ${serviceName}: Failed to export to ingest:`, errorText(err));
    }
  }

  return { tracerProvider, meterProvider, loggerProvider, callbackTimeoutMs, start, shutdown, forceFlush, verifyConnection };
}
