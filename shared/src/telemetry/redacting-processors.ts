// review:unreviewed

import { SpanKind } from '@opentelemetry/api';
import type { LogRecordProcessor } from '@opentelemetry/sdk-logs';
import type { ReadableSpan, SpanProcessor } from '@opentelemetry/sdk-trace';
import { redacted, redactText, redactValues } from './redact.ts';

/** The client's IP address and port under both semantic conventions, removed from every span: no trace needs them. */
const ipAttributes = ['client.address', 'network.peer.address', 'network.peer.port', 'http.client_ip', 'net.peer.ip', 'net.sock.peer.addr'];

/**
 * Removes IP addresses and secrets from an ended span in place: its API takes no writes.
 * `createOtelSDK` registers it first: the exporter and any debug processor read only the redacted span.
 */
export function createRedactingSpanProcessor(): SpanProcessor {
  return {
    onStart(): void {},
    onEnd(span: ReadableSpan): void {
      const name = redactText(span.name);
      if (name !== span.name) Object.assign(span, { name });
      for (const key of ipAttributes) delete span.attributes[key];
      const url = span.attributes['url.full'];
      // The address of a request this process makes can be a secret by itself: the span keeps its origin.
      if (span.kind === SpanKind.CLIENT && typeof url === 'string') {
        span.attributes['url.full'] = URL.parse(url)?.origin ?? redacted;
        delete span.attributes['url.path'];
        delete span.attributes['url.query'];
      }
      redactValues(span.attributes);
      for (const { attributes } of [...span.events, ...span.links]) if (attributes) redactValues(attributes);
      if (span.status.message) span.status.message = redactText(span.status.message);
    },
    async forceFlush(): Promise<void> {},
    async shutdown(): Promise<void> {},
  };
}

/** Removes secrets from a log record of the Logs API; `createOtelSDK` registers it before each exporting processor. */
export function createRedactingLogRecordProcessor(): LogRecordProcessor {
  return {
    onEmit(record): void {
      record.setBody(redactValues({ body: record.body }).body);
      record.setAttributes(redactValues({ ...record.attributes }));
    },
    async forceFlush(): Promise<void> {},
    async shutdown(): Promise<void> {},
  };
}
