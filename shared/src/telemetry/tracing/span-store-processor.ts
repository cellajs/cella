// review status:unreviewed

import { SpanStatusCode } from '@opentelemetry/api';
import type { ReadableSpan, SpanProcessor } from '@opentelemetry/sdk-trace';
import type { CleanSpanAttributes, SpanData } from './tracing.ts';

function hrTimeToMs(hrTime: [number, number]): number {
  return hrTime[0] * 1000 + hrTime[1] / 1_000_000;
}

function readableSpanToSpanData(span: ReadableSpan): SpanData {
  const ctx = span.spanContext();
  const startTime = hrTimeToMs(span.startTime);
  const endTime = hrTimeToMs(span.endTime);

  const attributes: CleanSpanAttributes = {};
  for (const [key, value] of Object.entries(span.attributes)) {
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      attributes[key] = value;
    }
  }

  return {
    traceId: ctx.traceId,
    spanId: ctx.spanId,
    parentSpanId: span.parentSpanContext?.spanId,
    name: span.name,
    startTime,
    endTime,
    duration: endTime - startTime,
    attributes,
    status: span.status.code === SpanStatusCode.ERROR ? 'error' : span.status.code === SpanStatusCode.OK ? 'ok' : 'unset',
    events: span.events.map((event) => ({ name: event.name, time: hrTimeToMs(event.time), attributes: event.attributes })),
  };
}

/** Converts each ended OTel span to `SpanData` for `onSpanEnd`, such as a `SpanStore`'s `addSpan`. */
export function createSpanStoreProcessor(onSpanEnd: (data: SpanData) => void): SpanProcessor {
  return {
    onStart(): void {},
    onEnd(span: ReadableSpan): void {
      onSpanEnd(readableSpanToSpanData(span));
    },
    async forceFlush(): Promise<void> {},
    async shutdown(): Promise<void> {},
  };
}
