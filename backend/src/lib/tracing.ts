import { propagation } from '@opentelemetry/api';
import type { SpanProcessor } from '@opentelemetry/sdk-trace';
import { type AppServiceConfig, appConfig } from 'shared';
import type { AppWorker } from 'shared/config-builder/types';
import { appWorkers } from 'shared/config-builder/workers.app';
import { createOtelSDK, type OtelSDK } from 'shared/telemetry/otel';
import { env } from '#/env';
import { otlpSink, serviceName } from '#/lib/otel-env';

/** A browser session id as Sentry's SDK writes it: 32 lowercase hex characters. */
const sessionIdPattern = /^[0-9a-f]{32}$/;

/**
 * Records on a request's spans the browser session that made it, from the `baggage` entry the frontend's API client
 * sends (`frontend/src/lib/monitoring.ts`). The caller writes that entry: only a value of a session id's shape is copied,
 * and no other entry becomes an attribute.
 */
const sessionBaggage: SpanProcessor = {
  onStart: (span, parentContext) => {
    const value = propagation.getBaggage(parentContext)?.getEntry('session.id')?.value;
    if (value && sessionIdPattern.test(value)) span.setAttribute('session.id', value);
  },
  onEnd: () => {},
  forceFlush: () => Promise.resolve(),
  shutdown: () => Promise.resolve(),
};

/**
 * The ports of this process's listeners whose app mounts `instrumentRequest`, as each entry passes them to `serve`: the
 * API's two, and those of MCP and of each `baseApp` worker, in a process of its own or folded into the API's.
 */
function tracedPorts(): number[] {
  const services: Readonly<Record<string, AppServiceConfig>> = appConfig.services;
  const baseAppServices = ['mcp', ...Object.entries<AppWorker>(appWorkers).flatMap(([name, { baseApp }]) => (baseApp ? [name] : []))];
  if (env.SERVICE !== 'api') return baseAppServices.includes(env.SERVICE) ? [services[env.SERVICE].port] : [];
  // `main.api.ts` folds each enabled one in under `singleVM`.
  const folded = appConfig.singleVM ? baseAppServices.filter((name) => services[name].enabled) : [];
  const { port, internalPort } = appConfig.services.backend;
  return [port, internalPort, ...folded.map((name) => services[name].port)];
}

/**
 * Backend OTel SDK from the shared factory. Every entry that starts it imports this module first, as a bare import: the
 * pg instrumentation it constructs patches only a `pg` loaded after it, and Biome sorts a named import back behind the
 * imports that load `pg`.
 */
export const otel: OtelSDK = createOtelSDK({
  serviceName,
  serviceVersion: env.RELEASE_SHA,
  sink: otlpSink,
  tracedPorts: tracedPorts(),
  // A local processor alone would start a trace pipeline that exports nothing.
  spanProcessors: otlpSink ? [sessionBaggage] : [],
  // The runtime pool's connections. pg-boss's own pool and the admin pool stay out.
  pool: { name: 'runtime', load: async () => (await import('#/db/db')).baseDb.$client },
});
