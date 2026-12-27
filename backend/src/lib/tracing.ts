// review:unreviewed

import process from 'node:process';
import { propagation } from '@opentelemetry/api';
import type { Instrumentation } from '@opentelemetry/instrumentation';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { PgInstrumentation } from '@opentelemetry/instrumentation-pg';
import { UndiciInstrumentation } from '@opentelemetry/instrumentation-undici';
import type { SpanProcessor } from '@opentelemetry/sdk-trace';
import { type AppServiceConfig, appConfig } from 'shared';
import { appBackendServices } from 'shared/config-builder/service-paths';
import type { AppBackendServiceConfig } from 'shared/config-builder/types';
import { createOtelSDK, type OtelSDK } from 'shared/telemetry/otel';
import { env } from '#/env';
import { serviceTelemetry } from '#/lib/service-telemetry';
import { queryRequestRoute } from '#/lib/traced-request';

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
  const tracedServices = [
    'mcp',
    ...Object.entries<AppBackendServiceConfig>(appBackendServices).flatMap(([name, { traceRequests }]) => (traceRequests ? [name] : [])),
  ];
  if (env.SERVICE !== 'api') return tracedServices.includes(env.SERVICE) ? [services[env.SERVICE].port] : [];
  // Under `singleVM`, `main.api.ts` folds each enabled one of these services into the API process.
  const folded = appConfig.singleVM ? tracedServices.filter((name) => services[name].enabled) : [];
  const { port, internalPort } = appConfig.services.backend;
  return [port, internalPort, ...folded.map((name) => services[name].port)];
}

/**
 * The HTTP, undici and pg instrumentations. Adding one also needs its package in the backend, whose bundle keeps @opentelemetry external.
 * A listener on request or response events of a `tracedPorts` port runs untraced: bind it to the handler's context.
 * instrumentation-pino is left out on purpose: the `mixin` of `createLogger` already stamps the trace ids on each line.
 */
export function instrumentations(tracedPorts: readonly number[]): Instrumentation[] {
  // Stable HTTP semantic conventions, read when an instrumentation is constructed.
  // biome-ignore lint/style/noProcessEnv: the OTel SDK reads this env var itself; writing it is the only way to pass the setting through
  process.env.OTEL_SEMCONV_STABILITY_OPT_IN ??= 'http';
  return [
    new HttpInstrumentation({
      ignoreIncomingRequestHook: ({ socket }) => socket.localPort !== undefined && tracedPorts.includes(socket.localPort),
    }),
    new UndiciInstrumentation(),
    // A connect makes no span: a transaction's span times its own wait for a connection.
    new PgInstrumentation({ requireParentSpan: true, ignoreConnectSpans: true }),
  ];
}

/**
 * Backend OTel SDK; every entry imports this module first, with a bare import that Biome does not sort.
 * Its pg instrumentation patches only a `pg` loaded after it.
 */
export const otel: OtelSDK = createOtelSDK({
  service: serviceTelemetry,
  // Without export nothing is instrumented, and a local processor alone would start a trace pipeline that exports nothing.
  instrumentations: serviceTelemetry.sink ? instrumentations(tracedPorts()) : [],
  spanProcessors: serviceTelemetry.sink ? [sessionBaggage, queryRequestRoute] : [],
  // The runtime pool only: pg-boss's own pool and the maintenance pool stay out.
  pool: { name: 'runtime', load: async () => (await import('#/db/db')).baseDb.$client },
});
