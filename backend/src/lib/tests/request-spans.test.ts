// review status:unreviewed

import { createServer, type Server } from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { context, propagation, SpanKind, trace } from '@opentelemetry/api';
import type { ReadableSpan } from '@opentelemetry/sdk-trace';
import { createOtelSDK } from 'shared/telemetry/otel';
import { collectingExporter } from 'shared/testing/telemetry';
import { afterEach, expect, it, vi } from 'vitest';
import { instrumentations } from '#/lib/tracing';

// A file of its own: the HTTP instrumentation patches `http` for the whole worker.

/** A listener whose every request opens a `work` span, as a handler's query would. */
const listen = async (): Promise<Server> => {
  const server = createServer((_request, response) => {
    trace.getTracer('test').startSpan('work').end();
    response.end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return server;
};
const portOf = (server: Server) => (server.address() as AddressInfo).port;

afterEach(() => {
  trace.disable();
  context.disable();
  propagation.disable();
});

it('leaves a request to a traced port without a span, and gives a request to any other port one', async () => {
  // The requests reach the listeners: the setup's `fetch` stub answers without sending.
  vi.unstubAllGlobals();
  const [traced, other] = await Promise.all([listen(), listen()]);
  const [tracedPort, otherPort] = [portOf(traced), portOf(other)];
  const exported: ReadableSpan[] = [];
  const otel = createOtelSDK({
    service: { name: 'test-api' },
    traceExporter: collectingExporter(exported),
    instrumentations: instrumentations([tracedPort]),
  });
  otel.start();
  // The instrumentation patches `http` once a module requires it after the SDK is made, as backend dependencies do.
  createRequire(import.meta.url)('node:http');

  try {
    for (const port of [tracedPort, otherPort]) await (await fetch(`http://127.0.0.1:${port}/`)).text();
    await otel.shutdown();
  } finally {
    traced.close();
    other.close();
  }

  // The traced port's request runs with tracing suppressed until the Hono middleware lifts it: here nothing lifts it.
  const servers = exported.filter((span) => span.kind === SpanKind.SERVER);
  expect(servers.map((span) => span.attributes['server.port'])).toEqual([otherPort]);
  const work = exported.filter((span) => span.name === 'work');
  expect(work.map((span) => span.parentSpanContext?.spanId)).toEqual([servers[0]?.spanContext().spanId]);
});
