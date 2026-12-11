// review status:unreviewed

import { type Span, trace } from '@opentelemetry/api';
import type { EntityType } from 'shared';
import { apiSpanNames, type CleanSpanAttributes, remoteParentContext, type TraceContext } from 'shared/telemetry/tracing';
import { otel } from '#/lib/tracing';

export { apiSpanNames as syncSpanNames };

const meter = otel.meterProvider.getMeter('app-sync');

const cdcMessagesReceived = meter.createCounter('sync.cdc.messages_received', {
  description: 'Messages received from CDC over its socket',
  unit: '{message}',
});

const tracer = trace.getTracer('app-sync');

/**
 * Start a sync span; the caller ends it.
 * @param name - Span name, from `syncSpanNames`.
 * @param attributes - Span attributes; null values are left off.
 * @param parent - The CDC span that sent the message, whose trace the new span joins as a child.
 */
export function startSyncSpan(name: string, attributes?: CleanSpanAttributes, parent?: TraceContext | null): Span {
  const span = tracer.startSpan(name, {}, parent ? remoteParentContext(parent) : undefined);
  for (const [key, value] of Object.entries(attributes ?? {})) {
    if (value !== null) span.setAttribute(key, value);
  }
  return span;
}

interface EventInput {
  type: string;
  subjectId?: string | null;
  entityType?: EntityType | null;
}

/** The attributes of an event span; an absent subject or entity type reads `null`. */
export const eventAttributes = (input: EventInput): CleanSpanAttributes => ({
  'event.type': input.type,
  'event.subject_id': input.subjectId ?? null,
  'event.entity_type': input.entityType ?? null,
});

/** Counts one CDC message the activity bus distributes, by its entity type. */
export const recordMessageReceived = (entityType: EntityType | 'unknown'): void => cdcMessagesReceived.add(1, { entity_type: entityType });
