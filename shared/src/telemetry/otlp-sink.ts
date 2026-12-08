/** The three OpenTelemetry signals a process exports. */
export type OtlpSignal = 'traces' | 'metrics' | 'logs';

/** Exporter options for one signal; empty when the exporter reads the `OTEL_EXPORTER_OTLP_*` variables itself. */
export type OtlpSink = (signal: OtlpSignal) => { url?: string; headers?: Record<string, string> };

/** The variables `resolveOtlpSink` reads. */
export interface OtlpSinkEnv {
  OTEL_EXPORTER_OTLP_ENDPOINT?: string;
}

/** Where a process exports its telemetry, or undefined when export is off. */
export function resolveOtlpSink(env: OtlpSinkEnv): OtlpSink | undefined {
  return env.OTEL_EXPORTER_OTLP_ENDPOINT ? () => ({}) : undefined;
}
