import { context, propagation, trace } from '@opentelemetry/api';
import { CompositePropagator, W3CBaggagePropagator, W3CTraceContextPropagator } from '@opentelemetry/core';
import { registerInstrumentations } from '@opentelemetry/instrumentation';
import { FetchInstrumentation } from '@opentelemetry/instrumentation-fetch';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { StackContextManager, TracerProvider } from '@opentelemetry/sdk-trace';
import { ATTR_SERVICE_NAME } from '@opentelemetry/semantic-conventions';
import { appConfig } from 'shared';
import { createSpanStore, createSpanStoreProcessor } from 'shared/telemetry/tracing';
import { escapeRegExp } from 'shared/utils/escape-regexp';
import { monitoringEnabled } from '~/lib/monitoring';

export const spanStore = createSpanStore({ maxSpans: 500 });

// Feeds the devtools in every mode and exports nothing.
const provider = new TracerProvider({
  resource: resourceFromAttributes({ [ATTR_SERVICE_NAME]: `${appConfig.slug}-frontend`, 'deployment.environment.name': appConfig.mode }),
  spanProcessors: [createSpanStoreProcessor({ store: spanStore })],
});

trace.setGlobalTracerProvider(provider);
context.setGlobalContextManager(new StackContextManager().enable());

// Without the monitoring SDK, API requests still carry the page's trace. The `backendUrl` check covers tests that mock `appConfig` partially.
if (!monitoringEnabled && appConfig.backendUrl) {
  propagation.setGlobalPropagator(new CompositePropagator({ propagators: [new W3CTraceContextPropagator(), new W3CBaggagePropagator()] }));
  const backendOrigin = new RegExp(`^${escapeRegExp(appConfig.backendUrl)}(/|$)`);
  registerInstrumentations({ instrumentations: [new FetchInstrumentation({ propagateTraceHeaderCorsUrls: [backendOrigin] })] });
}

export const tracer = trace.getTracer(`${appConfig.slug}-frontend`);
