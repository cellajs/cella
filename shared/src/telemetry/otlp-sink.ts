// review status:unreviewed

/** The three OpenTelemetry signals a process exports. */
export type OtlpSignal = 'traces' | 'metrics' | 'logs';

/** Exporter options for one signal; empty when the exporter reads the `OTEL_EXPORTER_OTLP_*` variables itself. */
export type OtlpSink = (signal: OtlpSignal) => { url?: string; headers?: Record<string, string> };

/** The variables `resolveOtlpSink` reads. */
export interface OtlpSinkEnv {
  OTEL_EXPORTER_OTLP_ENDPOINT?: string;
  OTEL_EXPORTER_OTLP_HEADERS?: string;
}

/**
 * Where a process exports its telemetry, or undefined when export is off. A machine's `OTEL_EXPORTER_OTLP_ENDPOINT`
 * wins, and the exporters read it themselves. The config's endpoint needs `OTEL_EXPORTER_OTLP_HEADERS`, its key.
 * @param configEndpoint - The mode's `monitoring.otlpEndpoint`, an OTLP/HTTP base URL; empty for none.
 */
export function resolveOtlpSink(env: OtlpSinkEnv, configEndpoint: string): OtlpSink | undefined {
  if (env.OTEL_EXPORTER_OTLP_ENDPOINT) return () => ({});
  if (!configEndpoint || !env.OTEL_EXPORTER_OTLP_HEADERS) return undefined;
  // An exporter adds the signal's path to the variable alone; a URL given in code is used as is.
  const base = configEndpoint.replace(/\/+$/, '');
  return (signal) => ({ url: `${base}/v1/${signal}` });
}
