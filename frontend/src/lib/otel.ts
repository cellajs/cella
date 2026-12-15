// review:unreviewed

import { context, propagation, trace } from '@opentelemetry/api';
import { CompositePropagator, W3CBaggagePropagator, W3CTraceContextPropagator } from '@opentelemetry/core';
import { registerInstrumentations } from '@opentelemetry/instrumentation';
import { FetchInstrumentation } from '@opentelemetry/instrumentation-fetch';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { StackContextManager, TracerProvider } from '@opentelemetry/sdk-trace';
import { ATTR_SERVICE_NAME } from '@opentelemetry/semantic-conventions';
import { appConfig } from 'shared';
import { createSpanStore, createSpanStoreProcessor } from 'shared/telemetry/tracing';
import { monitoringEnabled, traceTargets } from '~/lib/monitoring';

export const spanStore = createSpanStore();

// Feeds the devtools in every mode and exports nothing.
const provider = new TracerProvider({
  resource: resourceFromAttributes({ [ATTR_SERVICE_NAME]: `${appConfig.slug}-frontend`, 'deployment.environment.name': appConfig.mode }),
  spanProcessors: [createSpanStoreProcessor(spanStore.addSpan)],
});

trace.setGlobalTracerProvider(provider);
context.setGlobalContextManager(new StackContextManager().enable());

// Without the monitoring SDK, requests to the trace targets still carry the page's trace; `apiUrl` is unset in some test mocks.
if (!monitoringEnabled && appConfig.apiUrl) {
  propagation.setGlobalPropagator(new CompositePropagator({ propagators: [new W3CTraceContextPropagator(), new W3CBaggagePropagator()] }));
  registerInstrumentations({ instrumentations: [new FetchInstrumentation({ propagateTraceHeaderCorsUrls: traceTargets() })] });
}

export const tracer = trace.getTracer(`${appConfig.slug}-frontend`);
