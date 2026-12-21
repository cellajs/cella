// review:unreviewed

import { createContextKey } from '@opentelemetry/api';
import type { SpanProcessor } from '@opentelemetry/sdk-trace';

/** Active request server span metadata attached to child Postgres spans. */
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
 * Stamps `request.route` and `request.method` on Postgres spans opened during an active server span.
 * Uses custom keys because Sentry and Datadog treat spans with `http.request.method` as HTTP calls.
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
