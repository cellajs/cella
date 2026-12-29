// review:unreviewed

import { createRequire } from 'node:module';
import process from 'node:process';
import { propagation } from '@opentelemetry/api';
import type { Instrumentation } from '@opentelemetry/instrumentation';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { PgInstrumentation } from '@opentelemetry/instrumentation-pg';
import { UndiciInstrumentation } from '@opentelemetry/instrumentation-undici';
import type { SpanProcessor } from '@opentelemetry/sdk-trace';
import { createOtelSDK, type OtelSDK } from 'shared/telemetry/otel';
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

/**
 * The HTTP, undici and pg instrumentations. Adding one also needs its package in the backend, whose bundle keeps @opentelemetry external.
 * Server spans come from `instrumentRequest` alone, which a listener's app mounts.
 * instrumentation-pino is left out on purpose: the `mixin` of `createLogger` already stamps the trace ids on each line.
 */
function instrumentations(): Instrumentation[] {
  // Stable HTTP semantic conventions, read when an instrumentation is constructed.
  // biome-ignore lint/style/noProcessEnv: the OTel SDK reads this env var itself; writing it is the only way to pass the setting through
  process.env.OTEL_SEMCONV_STABILITY_OPT_IN ??= 'http';
  const constructed = [
    new HttpInstrumentation({ disableIncomingRequestInstrumentation: true }),
    new UndiciInstrumentation(),
    // A connect makes no span: a transaction's span times its own wait for a connection.
    new PgInstrumentation({ requireParentSpan: true, ignoreConnectSpans: true }),
  ];
  // The hooks patch a package when it is required, also one an import loaded before: a bundle imports `pg` first.
  const require = createRequire(import.meta.url);
  for (const name of ['pg', 'http', 'https']) require(name);
  return constructed;
}

/** Backend OTel SDK; its instrumentations patch `pg` and `http` whatever loaded them first. */
export const otel: OtelSDK = createOtelSDK({
  service: serviceTelemetry,
  // Without export nothing is instrumented, and a local processor alone would start a trace pipeline that exports nothing.
  instrumentations: serviceTelemetry.sink ? instrumentations() : [],
  spanProcessors: serviceTelemetry.sink ? [sessionBaggage, queryRequestRoute] : [],
  // The runtime pool only: pg-boss's own pool and the maintenance pool stay out.
  pool: { name: 'runtime', load: async () => (await import('#/db/db')).baseDb.$client },
});
