// review:unreviewed

import { context, SpanKind } from '@opentelemetry/api';
import { suppressTracing } from '@opentelemetry/core';
import { Hono } from 'hono';
import { createOtelSDK } from 'shared/telemetry/otel';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Env } from '#/core/context';
import { collectingExporter, defaultHeaders, type ExportedSpan } from './fixtures';

interface CapturedResponse {
  status: number;
  header: string | null;
  body: Record<string, unknown>;
}

/** A user quotes one id for a failed request: the server makes it, and the header, error body and span carry it. */
describe('request id', () => {
  const exported: ExportedSpan[] = [];
  const responses: CapturedResponse[] = [];

  beforeAll(async () => {
    const otel = createOtelSDK({ service: { name: 'test-api' }, traceExporter: collectingExporter(exported) });
    otel.start();
    const { apiApp } = await import('#/routes');
    const { instrumentRequest } = await import('#/middlewares/request-middlewares');
    // The HTTP instrumentation suppresses tracing on a port of `tracedPorts`; the middleware lifts the suppression.
    const asTracedPort = (send: () => Response | Promise<Response>) => context.with(suppressTracing(context.active()), send);

    // Without a session `/me` returns 401 with an error body; the second request brings an id of its own.
    for (const headers of [defaultHeaders, { ...defaultHeaders, 'X-Request-Id': 'caller-chosen-id' }]) {
      const response = await asTracedPort(() => apiApp.request('/me', { headers }));
      responses.push({
        status: response.status,
        header: response.headers.get('X-Request-Id'),
        body: (await response.json()) as Record<string, unknown>,
      });
    }

    // A dispatch into the app from inside a request's span, like an MCP tool call.
    const outer = new Hono<Env>().use('*', instrumentRequest).get('/outer', async (ctx) => {
      await apiApp.request('/me', { headers: defaultHeaders });
      return ctx.body(null, 204);
    });
    await asTracedPort(() => outer.request('/outer'));
    await otel.shutdown();
  });

  it('returns an error with the request id of its header', () => {
    for (const { status, header, body } of responses) {
      expect(status).toBe(401);
      expect(header).toMatch(/^[0-9a-f-]{36}$/);
      expect(body.instance).toBe(header);
      expect(body).not.toHaveProperty('logId');
    }
  });

  it('must not take the request id from the caller', () => {
    const [first, second] = responses;
    expect(second.header).not.toBe('caller-chosen-id');
    expect(second.header).not.toBe(first.header);
  });

  it('records the request id on the request span', () => {
    const recorded = exported.map((span) => span.attributes['http.response.header.x-request-id']);
    expect(recorded).toEqual(expect.arrayContaining(responses.map(({ header }) => header)));
  });

  it('gives a dispatch from inside a request span an internal span, and no second server span', () => {
    const traceId = exported.find((span) => span.name === 'GET /outer')?.spanContext().traceId;
    const spans = exported.filter((span) => span.spanContext().traceId === traceId);
    expect(spans.map((span) => [span.name, span.kind, span.attributes['http.response.status_code']])).toEqual([
      ['GET /me', SpanKind.INTERNAL, 401],
      ['GET /outer', SpanKind.SERVER, 204],
    ]);
  });
});
