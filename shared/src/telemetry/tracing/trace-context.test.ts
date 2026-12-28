// review:unreviewed

import { context, propagation, SpanKind, trace } from '@opentelemetry/api';
import type { ReadableSpan } from '@opentelemetry/sdk-trace';
import { afterEach, describe, expect, it } from 'vitest';
import { collectingExporter } from '../../testing/telemetry.ts';
import { createOtelSDK } from '../otel.ts';
import { remoteParentContext } from './trace-context.ts';

describe('remoteParentContext', () => {
  afterEach(() => {
    trace.disable();
    context.disable();
    propagation.disable();
  });

  const sender = { traceId: '0af7651916cd43dd8448eb211c80319c', spanId: 'b7ad6b7169203331' };

  const exportChildrenOf = async (...parents: Parameters<typeof remoteParentContext>[0][]) => exportSpansOf(SpanKind.INTERNAL, parents);

  const exportSpansOf = async (kind: SpanKind, parents: Parameters<typeof remoteParentContext>[0][]) => {
    const exported: ReadableSpan[] = [];
    const otel = createOtelSDK({ service: { name: 'test-service' }, traceExporter: collectingExporter(exported) });
    otel.start();
    for (const parent of parents) trace.getTracer('test').startSpan('receive', { kind }, remoteParentContext(parent)).end();
    await otel.shutdown();
    return exported;
  };

  it("starts a span in the sender's trace, as a child of the sender's span", async () => {
    const [span] = await exportChildrenOf(sender);

    expect(span?.spanContext().traceId).toBe(sender.traceId);
    expect(span?.parentSpanContext?.spanId).toBe(sender.spanId);
  });

  it('keeps the sampling decision of a sender that did not sample its span', async () => {
    const exported = await exportChildrenOf({ ...sender, traceFlags: 0 }, { ...sender, traceFlags: 1 });

    // Positive control: the sampled sender's child is exported, so the missing one was dropped by the flag.
    expect(exported).toHaveLength(1);
  });

  // A browser SDK that records no traces flags every API request's trace not sampled.
  it('records a request whose client flags its trace not sampled: a client cannot switch its records off', async () => {
    const exported = await exportSpansOf(SpanKind.SERVER, [{ ...sender, traceFlags: 0 }]);

    expect(exported.map((span) => span.spanContext().traceId)).toEqual([sender.traceId]);
  });
});
