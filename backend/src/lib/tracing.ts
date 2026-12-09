import { propagation } from '@opentelemetry/api';
import type { SpanProcessor } from '@opentelemetry/sdk-trace';
import { type AppServiceConfig, appConfig } from 'shared';
import { appBackendServices } from 'shared/config-builder/backend-services.app';
import type { AppBackendService } from 'shared/config-builder/types';
import { createOtelSDK, type OtelSDK } from 'shared/telemetry/otel';
import { env } from '#/env';
import { otlpSink, serviceName } from '#/lib/otel-env';

/** A browser session id as Sentry's SDK writes it. */
const sessionIdPattern = /^[0-9a-f]{32}$/;

/**
 * Copies the `session.id` baggage entry of the frontend's API client (`frontend/src/lib/monitoring.ts`) onto spans.
 * The caller writes the baggage: only a session-id-shaped value becomes an attribute, and no other entry does.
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

/** Ports of this process's listeners whose app mounts `instrumentRequest`, as each entry passes them to `serve`. */
function tracedPorts(): number[] {
  const services: Readonly<Record<string, AppServiceConfig>> = appConfig.services;
  const baseAppServices = ['mcp', ...Object.entries<AppBackendService>(appBackendServices).flatMap(([name, { baseApp }]) => (baseApp ? [name] : []))];
  if (env.SERVICE !== 'api') return baseAppServices.includes(env.SERVICE) ? [services[env.SERVICE].port] : [];
  // Under `singleVM`, `main.api.ts` folds each enabled one of these services into the API process.
  const folded = appConfig.singleVM ? baseAppServices.filter((name) => services[name].enabled) : [];
  const { port, internalPort } = appConfig.services.backend;
  return [port, internalPort, ...folded.map((name) => services[name].port)];
}

/**
 * Backend OTel SDK; every entry imports this module first, with a bare import that Biome does not sort.
 * Its pg instrumentation patches only a `pg` loaded after it.
 */
export const otel: OtelSDK = createOtelSDK({
  serviceName,
  serviceVersion: env.RELEASE_SHA,
  sink: otlpSink,
  tracedPorts: tracedPorts(),
  // A local processor alone would start a trace pipeline that exports nothing.
  spanProcessors: otlpSink ? [sessionBaggage] : [],
  // The runtime pool only: pg-boss's own pool and the admin pool stay out.
  pool: { name: 'runtime', load: async () => (await import('#/db/db')).baseDb.$client },
});
