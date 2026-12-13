// review status:unreviewed

import { createContextKey } from '@opentelemetry/api';
import type { SpanProcessor } from '@opentelemetry/sdk-trace';

/** A request that has a server span, as its spans to Postgres name it. */
export class TracedRequest {
  readonly route: string;
  readonly method: string;
  /** False once the server span ends: what the request started may still run. */
  open = true;
  constructor(route: string, method: string) {
    this.route = route;
    this.method = method;
  }
}

/** Holds the `TracedRequest` in the context of its server span. */
export const tracedRequestKey = createContextKey('backend traced request');

/**
 * Names the request's route and method on each query and transaction span that starts while its server span is open.
 * A monitor then counts a statement under its route without a join.
 * The keys are the template's own: Sentry and Datadog read a span with `http.request.method` as an HTTP call, a query too.
 */
export const queryRequestRoute: SpanProcessor = {
  onStart: (span, parentContext) => {
    if (span.attributes['db.system.name'] !== 'postgresql') return;
    const request = parentContext.getValue(tracedRequestKey);
    if (!(request instanceof TracedRequest) || !request.open) return;
    span.setAttributes({ 'request.route': request.route, 'request.method': request.method });
  },
  onEnd: () => {},
  forceFlush: () => Promise.resolve(),
  shutdown: () => Promise.resolve(),
};
