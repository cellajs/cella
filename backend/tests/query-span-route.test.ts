// review:unreviewed

import { context, SpanKind, trace } from '@opentelemetry/api';
import { suppressTracing } from '@opentelemetry/core';
import { Hono, type MiddlewareHandler } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { createOtelSDK } from 'shared/telemetry/otel';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Env } from '#/core/context';
import { queryRequestRoute } from '#/lib/traced-request';
import { collectingExporter, type ExportedSpan } from './fixtures';

/** A monitor counts a statement under the request that ran it, by the route and method that request's span ends with. */
describe('query span route', () => {
  const exported: ExportedSpan[] = [];
  const named = (name: string) => exported.find((span) => span.name === name);
  const requestOf = (name: string) => [named(name)?.attributes['request.route'], named(name)?.attributes['request.method']];
  /** The route and method of the one server span in the trace of `name`. */
  const serverRequestOf = (name: string) => {
    const traceId = named(name)?.spanContext().traceId;
    const server = exported.find((span) => span.kind === SpanKind.SERVER && span.spanContext().traceId === traceId);
    return [server?.attributes['http.route'], server?.attributes['http.request.method']];
  };

  beforeAll(async () => {
    const otel = createOtelSDK({
      service: { name: 'test-api' },
      traceExporter: collectingExporter(exported),
      spanProcessors: [queryRequestRoute],
    });
    otel.start();
    const { instrumentRequest } = await import('#/middlewares/request-middlewares');
    // As the pg instrumentation and `transactionOpenedWith` start theirs, each on a tracer of its own.
    const postgresSpan = (name: string, scope = '@opentelemetry/instrumentation-pg') =>
      trace
        .getTracer(scope)
        .startSpan(name, { kind: SpanKind.CLIENT, attributes: { 'db.system.name': 'postgresql' } })
        .end();
    const guard: MiddlewareHandler<Env> = async (_ctx, next) => {
      postgresSpan('query in guard');
      await next();
    };
    const requestEnded = Promise.withResolvers<void>();
    let lateQuery = Promise.resolve();

    const items = new Hono<Env>()
      .use('*', instrumentRequest)
      // A global rejection, such as the CSRF check's: no handler runs.
      .use('*', async (ctx, next) => {
        if (ctx.req.header('x-reject')) throw new HTTPException(403);
        await next();
      })
      .get('/items/:itemId', guard, (ctx) => {
        postgresSpan('query in handler');
        postgresSpan('transaction in handler', 'app-db');
        trace.getTracer('app').startSpan('span of no database').end();
        lateQuery = requestEnded.promise.then(() => postgresSpan('query after its request'));
        return ctx.body(null, 204);
      })
      .get('/notes/:noteId', (ctx) => {
        postgresSpan('query in dispatched request');
        return ctx.body(null, 204);
      })
      .onError((_err, ctx) => {
        postgresSpan('query in error handler');
        return ctx.body(null, 403);
      });
    // An MCP tool call's shape: the tool's request sends another through an app in process.
    const tools = new Hono<Env>().use('*', instrumentRequest).post('/tools/:toolId', async (ctx) => {
      await items.request('/notes/n1');
      return ctx.body(null, 204);
    });

    // The HTTP instrumentation suppresses tracing on a port of `tracedPorts`; the middleware lifts the suppression.
    const asTracedPort = (send: () => Response | Promise<Response>) => context.with(suppressTracing(context.active()), send);
    await asTracedPort(() => items.request('/items/i1'));
    await asTracedPort(() => items.request('/items/i1', { headers: { 'x-reject': 'yes' } }));
    await asTracedPort(() => tools.request('/tools/t1', { method: 'POST' }));
    requestEnded.resolve();
    await lateQuery;
    postgresSpan('query in job');
    await otel.shutdown();
  });

  it.each([
    ['query in guard', '/items/:itemId', 'GET'],
    ['query in handler', '/items/:itemId', 'GET'],
    ['transaction in handler', '/items/:itemId', 'GET'],
    ['query in error handler', '/items/:itemId', 'GET'],
    ['query in dispatched request', '/tools/:toolId', 'POST'],
  ])('holds on a %s the request its server span holds', (name, route, method) => {
    expect(requestOf(name)).toEqual([route, method]);
    expect(serverRequestOf(name)).toEqual([route, method]);
  });

  it.each(['span of no database', 'query after its request', 'query in job'])('holds no request on a %s', (name) => {
    expect(named(name)).toBeDefined();
    expect(requestOf(name)).toEqual([undefined, undefined]);
  });
});
