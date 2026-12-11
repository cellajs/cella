// review status:unreviewed

import type { AnyValue, Attributes } from '@opentelemetry/api';
import type { ReadableSpan, SpanProcessor } from '@opentelemetry/sdk-trace';
import { isFailedQueryMessage, redactedFailedQuery, replaceInStack } from '../failed-query.ts';
import { redactText, redactUrl } from '../redact-url.ts';

function isStringArray(value: AnyValue): value is (string | null | undefined)[] {
  return Array.isArray(value) && value.some((item: unknown) => typeof item === 'string');
}

/** The client's IP address and port under both semantic conventions, removed from every span: no trace needs them. */
const ipAttributes = ['client.address', 'network.peer.address', 'network.peer.port', 'http.client_ip', 'net.peer.ip', 'net.sock.peer.addr'];

/** A failed query's whole message is replaced: its values may span any number of lines. */
function redactMessage(message: string): string {
  return isFailedQueryMessage(message) ? redactedFailedQuery : redactText(message);
}

function redactAttributes(attributes: Attributes): void {
  for (const [key, value] of Object.entries(attributes)) {
    if (typeof value === 'string') attributes[key] = redactText(value);
    else if (value !== undefined && isStringArray(value)) {
      attributes[key] = value.map((item) => (typeof item === 'string' ? redactText(item) : item));
    }
  }
}

function redactException(attributes: Attributes): void {
  const message = attributes['exception.message'];
  if (typeof message !== 'string') return;
  const redactedMessage = redactMessage(message);
  attributes['exception.message'] = redactedMessage;
  const stack = attributes['exception.stacktrace'];
  if (typeof stack === 'string') attributes['exception.stacktrace'] = replaceInStack(stack, message, redactedMessage);
}

/**
 * Removes IP addresses, secrets and failed-query values from an ended span in place: its API takes no writes.
 * `createOtelSDK` registers it first: the exporter and any debug processor read only the redacted span.
 */
export function createRedactingSpanProcessor(): SpanProcessor {
  return {
    onStart(): void {},
    onEnd(span: ReadableSpan): void {
      const name = redactUrl(span.name);
      if (name !== span.name) Object.assign(span, { name });
      for (const key of ipAttributes) delete span.attributes[key];
      redactAttributes(span.attributes);
      for (const event of span.events) {
        if (!event.attributes) continue;
        redactException(event.attributes);
        redactAttributes(event.attributes);
      }
      if (span.status.message) span.status.message = redactMessage(span.status.message);
    },
    async forceFlush(): Promise<void> {},
    async shutdown(): Promise<void> {},
  };
}
